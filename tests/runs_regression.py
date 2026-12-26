"""Runs view, end to end: hand-built transcripts -> cc-stats -> data.json (run after cargo build)."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

import report_payload

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / os.environ.get('CC_STATS_BIN', 'target/debug/cc-stats')
_n = [0]


def _id():
    _n[0] += 1
    return f'id{_n[0]}'


def _base(kind, ts, cwd, **extra):
    return {'type': kind, 'uuid': extra.pop('uuid', None) or _id(), 'timestamp': ts, 'cwd': cwd, **extra}


def prompt(ts, uuid, text='do it', cwd='/fixture/a'):
    return _base('user', ts, cwd, uuid=uuid, origin={'kind': 'human'}, message={'role': 'user', 'content': text})


def command(ts, uuid, name, cwd='/fixture/a'):
    text = f'<command-message>{name}</command-message>\n<command-name>/{name}</command-name>'
    return prompt(ts, uuid, text, cwd)


def assistant(ts, skills=(), cwd='/fixture/a', sidechain=False):
    content = [{'type': 'tool_use', 'id': 't', 'name': 'Skill', 'input': {'skill': s}} for s in skills]
    return _base('assistant', ts, cwd, requestId=_id(), isSidechain=sidechain, message={
        'id': _id(), 'model': 'claude-opus-5', 'content': content or [{'type': 'text', 'text': 'ok'}],
        'usage': {'input_tokens': 1, 'output_tokens': 1}})


def tool_result(ts, cwd='/fixture/a'):
    return _base('user', ts, cwd, message={'role': 'user', 'content': [{'type': 'tool_result', 'tool_use_id': 't', 'content': 'ok'}]})


def interrupt(ts, cwd='/fixture/a'):
    return _base('user', ts, cwd, message={'role': 'user', 'content': [{'type': 'text', 'text': '[Request interrupted by user]'}]})


def tool_call(ts, name, cwd='/fixture/a'):
    return _base('assistant', ts, cwd, requestId=_id(), message={
        'id': _id(), 'model': 'claude-opus-5', 'content': [{'type': 'tool_use', 'id': 't', 'name': name, 'input': {}}],
        'usage': {'input_tokens': 1, 'output_tokens': 1}})


# p1: /spectra-apply, one interrupt mid-run, then a 3 h silence that must be capped at the 15 min gap
P1 = [command('2026-11-02T10:00:00Z', 'p1', 'spectra-apply'), assistant('2026-11-02T10:00:30Z'),
      tool_result('2026-11-02T10:01:00Z'), assistant('2026-11-02T10:10:00Z'), interrupt('2026-11-02T10:10:05Z'),
      assistant('2026-11-02T10:20:00Z'), assistant('2026-11-02T13:20:00Z')]
SESSION_A = P1 + [
    # p2: no command, first skill is the trigger; the run ends on an interrupt
    prompt('2026-11-03T09:00:00Z', 'p2'), assistant('2026-11-03T09:00:20Z', ['spectra-verify']), interrupt('2026-11-03T09:00:25Z'),
    # p3: plain prompt; the subagent line after it must not extend it
    prompt('2026-11-03T10:00:00Z', 'p3'), assistant('2026-11-03T10:01:00Z'), assistant('2026-11-03T10:30:00Z', sidechain=True),
    # p4: local command, p5: prompt nobody answered -> neither is a run
    command('2026-11-03T11:00:00Z', 'p4', 'compact'), assistant('2026-11-03T11:00:05Z'),
    prompt('2026-11-04T09:00:00Z', 'p5'), tool_result('2026-11-04T09:00:10Z'),
    # p7 overlaps the /goal run in project B
    prompt('2026-11-09T08:05:00Z', 'p7'), assistant('2026-11-09T08:15:00Z'),
]
# a resumed session copies the start of p1 into a new file and adds p6
SESSION_A_RESUMED = P1[:3] + [prompt('2026-11-05T09:00:00Z', 'p6'), assistant('2026-11-05T09:00:40Z')]
SUBAGENT = [prompt('2026-11-02T11:00:00Z', 'sub1'), assistant('2026-11-02T11:30:00Z')]
# session C fans out: the main agent works 08:00-08:10 while two subagents overlap each other (08:01-08:09, 08:02-08:08)


def calls_agents(ts, *ids):
    row = assistant(ts, cwd='/fixture/c')
    row['message']['content'] = [{'type': 'tool_use', 'id': i, 'name': 'Agent', 'input': {}} for i in ids]
    return row


def agents_done(ts, *ids):
    content = [{'type': 'tool_result', 'tool_use_id': i, 'content': 'ok'} for i in ids]
    return _base('user', ts, '/fixture/c', uuid=_id(), message={'role': 'user', 'content': content})


SESSION_C = [command('2026-11-16T08:00:00Z', 'c1', 'fan-out', '/fixture/c'),
             calls_agents('2026-11-16T08:01:00Z', 'ag-a', 'ag-b'), agents_done('2026-11-16T08:09:00Z', 'ag-a', 'ag-b'),
             assistant('2026-11-16T08:10:00Z', cwd='/fixture/c')]


def sidechain(ts, kind, cwd='/fixture/c'):
    return {**(prompt(ts, _id(), 'sub task', cwd) if kind == 'user' else assistant(ts, cwd=cwd)), 'isSidechain': True}


SUB_C_A = [sidechain('2026-11-16T08:01:00Z', 'user'), sidechain('2026-11-16T08:09:00Z', 'assistant')]
SUB_C_B = [sidechain('2026-11-16T08:02:00Z', 'user'), sidechain('2026-11-16T08:08:00Z', 'assistant')]
SESSION_B = [command('2026-11-09T08:00:00Z', 'q1', 'goal', '/fixture/b'), assistant('2026-11-09T08:10:00Z', cwd='/fixture/b')]


class RunsRegression(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix='cc-stats-runs-')
        base = Path(cls.tmp.name)
        files = {'proj-a/s1.jsonl': SESSION_A, 'proj-a/s1-resumed.jsonl': SESSION_A_RESUMED,
                 'proj-a/s1/subagents/agent-1.jsonl': SUBAGENT, 'proj-b/s2.jsonl': SESSION_B,
                 'proj-c/s3.jsonl': SESSION_C, 'proj-c/s3/subagents/agent-a.jsonl': SUB_C_A,
                 'proj-c/s3/subagents/agent-b.jsonl': SUB_C_B}
        for name, rows in files.items():
            path = base / 'projects' / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(''.join(json.dumps(r) + '\n' for r in rows))
        subprocess.run([str(BIN), '--no-quota', '--dir', str(base / 'projects'), '--out', str(base / 'out'),
                        '--all', '--tz', 'UTC', '--format', 'json'], capture_output=True, text=True, check=True)
        cls.data_path = base / 'out/data.json'
        cls.data = json.loads(cls.data_path.read_text())
        cls.by_trigger = {t['name']: t for t in cls.data['by_trigger']}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_only_answered_main_session_prompts_become_runs_and_resume_copies_count_once(self):
        # p1 p2 p3 p6 p7 q1 c1; not p4 (local command), p5 (unanswered), the subagents' lines, nor the copy of p1
        self.assertEqual(len(self.data['runs']), 7)
        self.assertEqual(sorted(t['runs'] for t in self.data['by_trigger']), [1, 1, 1, 1, 3])

    def test_triggers_are_discovered_from_commands_then_skills_then_plain_prompts(self):
        self.assertEqual(set(self.by_trigger), {'spectra-apply', 'spectra-verify', 'goal', 'fan-out', '(plain prompt)'})

    def test_gaps_are_capped_so_a_three_hour_silence_counts_fifteen_minutes(self):
        # 30+30+540+5+595 s of activity, then the 3 h gap counts as 900 s
        self.assertEqual(self.by_trigger['spectra-apply']['max_sec'], 2100)

    def test_interrupts_are_counted_and_the_last_marks_how_a_run_ended(self):
        apply_ = next(r for r in self.data['runs'] if r['trigger'] == 'spectra-apply')
        verify = next(r for r in self.data['runs'] if r['trigger'] == 'spectra-verify')
        self.assertEqual((apply_['interrupts'], apply_['ended_by_interrupt']), (1, False))
        self.assertEqual((verify['interrupts'], verify['ended_by_interrupt'], verify['dur_sec']), (1, True, 25))

    def test_subagent_traffic_does_not_extend_the_parent_run(self):
        plain = sorted(r['dur_sec'] for r in self.data['runs'] if r['trigger'] == '(plain prompt)')
        self.assertEqual(plain, [40, 60, 600])

    def test_trigger_summary_uses_nearest_rank_percentiles(self):
        plain = self.by_trigger['(plain prompt)']
        self.assertEqual((plain['median_sec'], plain['p90_sec'], plain['max_sec']), (60, 600, 600))

    def test_weekly_rows_and_parallelism_come_from_run_intervals(self):
        weeks = {w['week']: w for w in self.data['runs_weekly_total']}
        self.assertEqual(set(weeks), {'2026-11-02', '2026-11-09', '2026-11-16'})
        w = weeks['2026-11-09']  # /goal 08:00-08:10 and p7 08:05-08:15 overlap for 5 minutes
        self.assertEqual(w['peak_parallel'], 2)
        self.assertAlmostEqual(w['hours'] * 3600, 1200)
        self.assertAlmostEqual(w['union_hours'] * 3600, 900)
        self.assertAlmostEqual(w['avg_parallel'], 1200 / 900)
        self.assertEqual((w['peak_parallel_all'], w['subagent_hours'], w['peak_subagents']), (2, 0, 0), 'no subagents that week: both views agree')
        self.assertAlmostEqual(w['avg_parallel_all'], w['avg_parallel'])

    def test_subagents_are_counted_as_working_threads_not_as_extra_waiting(self):
        w = {x['week']: x for x in self.data['runs_weekly_total']}['2026-11-16']
        # main 08:00-08:10 (600 s) with subagents 08:01-08:09 and 08:02-08:08 inside it
        self.assertEqual((w['peak_parallel'], w['peak_parallel_all'], w['peak_subagents']), (1, 2, 2))
        self.assertAlmostEqual(w['hours'] * 3600, 600)
        self.assertAlmostEqual(w['subagent_hours'] * 3600, 840)
        # main time while a subagent works is dropped: 120 s of main + 840 s of subagents
        self.assertAlmostEqual(w['hours_all'] * 3600, 960)
        self.assertAlmostEqual(w['union_hours_all'] * 3600, 600)
        self.assertAlmostEqual(w['avg_parallel_all'], 1.6)

    def test_a_lone_subagent_far_from_the_main_run_adds_hours_not_parallelism(self):
        w = {x['week']: x for x in self.data['runs_weekly_total']}['2026-11-02']
        # the s1 subagent ran 11:00 with a 30 min silence (capped to 15 min), after every main run of the week
        self.assertAlmostEqual(w['subagent_hours'] * 3600, 900)
        self.assertEqual(w['peak_parallel_all'], w['peak_parallel'])
        self.assertAlmostEqual(w['hours_all'] * 3600, w['hours'] * 3600 + 900)

    def test_run_exclude_drops_a_command_on_request(self):
        with tempfile.TemporaryDirectory(prefix='cc-stats-runs-ex-') as tmp:
            out = Path(tmp) / 'out'
            subprocess.run([str(BIN), '--no-quota', '--dir', str(self.data_path.parents[1] / 'projects'), '--out', str(out), '--all',
                            '--tz', 'UTC', '--format', 'json', '--run-exclude', 'GOAL'], capture_output=True, text=True, check=True)
            names = {t['name'] for t in json.loads((out / 'data.json').read_text())['by_trigger']}
        self.assertNotIn('goal', names)

    def test_the_viewer_recomputes_the_same_numbers_as_data_json(self):
        r = subprocess.run(['node', str(ROOT / 'tests/select_runs.cjs'), str(self.data_path)], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)



EVIL = '</script><img src=x onerror=alert(1)>'


class BashWaitRegression(unittest.TestCase):
    """A Bash call's wait is the command running, so it may exceed the 15 min cap (up to 2 h); other waits may not."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix='cc-stats-bash-')
        base = Path(cls.tmp.name)
        cwd = '/fixture/bash'
        rows = [
            # 2026-11-20: a 60 min Bash command -> all 60 min count (3600 + 10 + 10)
            prompt('2026-11-20T10:00:00Z', 'b1', 'build', cwd), tool_call('2026-11-20T10:00:10Z', 'Bash', cwd),
            tool_result('2026-11-20T11:00:10Z', cwd), assistant('2026-11-20T11:00:20Z', cwd=cwd),
            # 2026-11-21: a 60 min wait after a Read is idle time -> capped at 15 min (900 + 10 + 10)
            prompt('2026-11-21T10:00:00Z', 'b2', 'read', cwd), tool_call('2026-11-21T10:00:10Z', 'Read', cwd),
            tool_result('2026-11-21T11:00:10Z', cwd), assistant('2026-11-21T11:00:20Z', cwd=cwd),
            # 2026-11-22: a 3 h Bash command -> capped at the 2 h Bash cap (7200 + 10 + 10)
            prompt('2026-11-22T10:00:00Z', 'b3', 'long', cwd), tool_call('2026-11-22T10:00:10Z', 'Bash', cwd),
            tool_result('2026-11-22T13:00:10Z', cwd), assistant('2026-11-22T13:00:20Z', cwd=cwd),
            # 2026-11-23: a Bash call answered by an interrupt marker 3 h later is idle, not a result (900 + 10 + 10)
            prompt('2026-11-23T10:00:00Z', 'b4', 'interrupted', cwd), tool_call('2026-11-23T10:00:10Z', 'Bash', cwd),
            interrupt('2026-11-23T13:00:10Z', cwd), assistant('2026-11-23T13:00:20Z', cwd=cwd),
        ]
        path = base / 'projects/proj-bash/s.jsonl'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(''.join(json.dumps(r) + '\n' for r in rows))
        subprocess.run([str(BIN), '--no-quota', '--dir', str(base / 'projects'), '--out', str(base / 'out'),
                        '--all', '--tz', 'UTC', '--format', 'json'], capture_output=True, text=True, check=True)
        cls.data = json.loads((base / 'out/data.json').read_text())

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_only_the_bash_wait_gets_the_two_hour_cap(self):
        durations = {r['date']: r['dur_sec'] for r in self.data['runs']}
        self.assertEqual(durations, {'2026-11-20': 3620, '2026-11-21': 920, '2026-11-22': 7220, '2026-11-23': 920})


class HeatmapRegression(unittest.TestCase):
    """runs_heat: agent time by weekday and local hour. Monday 2026-11-16 (weekday 0), UTC."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix='cc-stats-heat-')
        base = Path(cls.tmp.name)
        cwd = '/fixture/heat'
        rows = [
            # every step stays under the 15 min gap cap, so the full 30 min (hour 10) and 20 min (hour 14) count
            prompt('2026-11-16T10:00:00Z', 'h1', 'morning', cwd), assistant('2026-11-16T10:10:00Z', cwd=cwd),
            assistant('2026-11-16T10:20:00Z', cwd=cwd), assistant('2026-11-16T10:30:00Z', cwd=cwd),
            prompt('2026-11-16T14:00:00Z', 'h2', 'afternoon', cwd), assistant('2026-11-16T14:10:00Z', cwd=cwd),
            assistant('2026-11-16T14:20:00Z', cwd=cwd),
        ]
        path = base / 'projects/proj-heat/s.jsonl'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(''.join(json.dumps(r) + '\n' for r in rows))
        subprocess.run([str(BIN), '--no-quota', '--dir', str(base / 'projects'), '--out', str(base / 'out'),
                        '--all', '--tz', 'UTC', '--format', 'json'], capture_output=True, text=True, check=True)
        cls.data = json.loads((base / 'out/data.json').read_text())
        cls.cells = {(c['weekday'], c['hour']): c for c in cls.data['runs_heat']}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_every_weekday_hour_has_a_cell(self):
        self.assertEqual(len(self.cells), 168)

    def test_work_lands_in_the_hour_it_started_in(self):
        self.assertAlmostEqual(self.cells[(0, 10)]['hours'], 0.5)
        self.assertAlmostEqual(self.cells[(0, 14)]['hours'], 1 / 3)
        self.assertEqual((self.cells[(0, 11)]['hours'], self.cells[(0, 11)]['avg_parallel']), (0, 0))

    def test_one_agent_at_a_time_averages_and_peaks_at_one(self):
        self.assertEqual((self.cells[(0, 10)]['avg_parallel'], self.cells[(0, 10)]['peak_parallel']), (1, 1))

    def test_the_cells_add_up_to_the_weekly_agent_hours(self):
        weekly = sum(w['hours_all'] for w in self.data['runs_weekly_total'])
        self.assertAlmostEqual(sum(c['hours'] for c in self.cells.values()), weekly)


class TurnDurationRegression(unittest.TestCase):
    """The harness's own turn time wins over the gap estimate, and says so."""

    def test_a_recorded_turn_is_reported_with_its_source(self):
        with tempfile.TemporaryDirectory(prefix='cc-stats-turn-') as tmp:
            base = Path(tmp)
            end = {'type': 'system', 'subtype': 'turn_duration', 'durationMs': 2_400_000,
                   'timestamp': '2026-11-02T10:40:00Z', 'uuid': 'td', 'cwd': '/fixture/a'}
            rows = [prompt('2026-11-02T10:00:00Z', 't1'), assistant('2026-11-02T10:05:00Z'),
                    assistant('2026-11-02T10:40:00Z'), end]
            path = base / 'projects/p/s.jsonl'
            path.parent.mkdir(parents=True)
            path.write_text(''.join(json.dumps(r) + '\n' for r in rows))
            subprocess.run([str(BIN), '--no-quota', '--no-git', '--dir', str(base / 'projects'),
                            '--out', str(base / 'out'), '--all', '--tz', 'UTC'],
                           capture_output=True, text=True, check=True)
            run = json.loads((base / 'out/data.json').read_text())['runs'][0]
        self.assertEqual((run['dur_sec'], run['dur_source']), (2400, 'recorded'))


class ReportEmbedding(unittest.TestCase):
    """Names come from transcripts, so they must not be able to end the <script> element they are embedded in."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix='cc-stats-embed-')
        base = Path(cls.tmp.name)
        rows = [command('2026-11-02T10:00:00Z', 'e1', EVIL, '/fixture/<x>'), assistant('2026-11-02T10:00:30Z', [EVIL + '2\u2028\u2029'], '/fixture/<x>')]
        path = base / 'projects/proj-x/s.jsonl'
        path.parent.mkdir(parents=True)
        path.write_text(''.join(json.dumps(r) + '\n' for r in rows))
        subprocess.run([str(BIN), '--no-quota', '--dir', str(base / 'projects'), '--out', str(base / 'out'), '--all', '--tz', 'UTC'],
                       capture_output=True, text=True, check=True)
        cls.html = (base / 'out/report.html').read_text()
        files = [f.strip() for f in (ROOT / 'ui/manifest.txt').read_text().splitlines()]
        parts = lambda ext: ''.join((ROOT / 'ui' / f).read_text() for f in files
                                    if f.endswith(ext) and not f.startswith('#'))
        cls.template = ((ROOT / 'ui/index.html').read_text()
                        .replace('/*__CC_STYLES__*/', parts('.css'))
                        .replace('/*__CC_SCRIPTS__*/', parts('.js')))

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_a_hostile_name_cannot_end_the_script_element(self):
        self.assertEqual(self.html.count('</script'), self.template.count('</script'))
        self.assertNotIn('<img src=x onerror', self.html)
        self.assertEqual(self.html.count('<!--'), self.template.count('<!--'))

    def test_the_embedded_data_still_round_trips_exactly(self):
        data = report_payload.decode(self.html)
        self.assertEqual(data['runs'][0]['trigger'], EVIL)
        self.assertEqual(data['runs'][0]['skills'], [EVIL + '2\u2028\u2029'])

    def test_no_transcript_text_reaches_the_script_as_text(self):
        # the payload is base64, so nothing in a name can be read as markup or a line terminator
        script = self.html.split('const PAYLOAD = ', 1)[1].split('const STORAGE_KEY', 1)[0]
        self.assertNotIn('\u2028', script)
        self.assertNotIn(EVIL, self.html)


if __name__ == '__main__':
    unittest.main()
