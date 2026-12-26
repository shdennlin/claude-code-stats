"""Fields the redesigned viewer needs: scan_from, activity, landed_daily, hourly tokens, plugin usage."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tests/fixtures'))
from make_fixture import Transcript, at  # noqa: E402
from outcomes_regression import ME, build_history  # noqa: E402
from runs_regression import assistant, prompt  # noqa: E402

BIN = ROOT / os.environ.get('CC_STATS_BIN', 'target/debug/cc-stats')


class Fields(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix='cc-stats-fields-')
        cls.base = Path(cls.tmp.name)
        cls.home = cls.base / 'home'
        cls.home.mkdir()
        cls.repo = cls.base / 'repo-a'
        build_history(cls.repo, cls.home)
        cwd = str(cls.repo)
        plugin = {'attributionPlugin': 'plug'}

        def write(name, session, events):
            t = Transcript(session, cwd, 'main')
            for when, mid in events:
                t.reply(when, mid, attribution=plugin)
            t.write(cls.base / 'projects' / name / f'{session}.jsonl')
        # +08:00: 09:00-09:10 and 09:05-09:20 overlap; 23:55-00:05 crosses midnight
        write('p', 'one', [(at(5, 1, 0), 'a'), (at(5, 1, 10), 'b')])
        write('p', 'two', [(at(5, 1, 5), 'c'), (at(5, 1, 20), 'd')])
        write('p', 'late', [(at(6, 15, 55), 'e'), (at(6, 16, 5), 'f')])
        # a run in the week the repo history lands, so the repo is read
        rows = [prompt('2026-11-04T12:00:00Z', 'u1', 'work', cwd),
                assistant('2026-11-04T12:05:00Z', [], cwd)]
        (cls.base / 'projects/p/git.jsonl').write_text(''.join(json.dumps(r) + '\n' for r in rows))

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def report(self, *extra):
        out = self.base / 'out'
        env = {**os.environ, 'HOME': str(self.home), 'GIT_CONFIG_GLOBAL': os.devnull,
               'GIT_CONFIG_NOSYSTEM': '1'}
        subprocess.run([str(BIN), '--no-quota', '--dir', str(self.base / 'projects'), '--out',
                        str(out), '--tz', '+08:00', '--format', 'json', *(extra or ['--all'])],
                       capture_output=True, text=True, check=True, env=env)
        return json.loads((out / 'data.json').read_text())

    def test_scan_from_says_where_loading_started(self):
        self.assertIsNone(self.report()['summary']['scan_from'])
        self.assertEqual(self.report('--from', '2026-10-06')['summary']['scan_from'], '2026-10-06')

    def test_activity_is_merged_per_day_and_split_at_midnight(self):
        activity = {a['date']: a['intervals'] for a in self.report()['activity']}
        self.assertEqual(activity['2026-10-05'], [[540, 560]])
        self.assertEqual(activity['2026-10-06'], [[1435, 1440]])
        self.assertEqual(activity['2026-10-07'], [[0, 5]])

    def test_hourly_tokens_add_up_and_plugins_can_be_summed_by_day(self):
        days = self.report()['session_days']
        for d in days:
            total = sum(v for k, v in d['tokens'].items() if k != 'iterations')
            self.assertEqual(sum(d['by_hour_tokens']), total, d['date'])
        plugin = [d['by_plugin_usage']['plug'] for d in days if d['date'] == '2026-10-05']
        self.assertEqual(sum(p['messages'] for p in plugin), 4)
        self.assertEqual(sum(p['tokens'] for p in plugin), 4 * 21700)
        self.assertAlmostEqual(sum(p['cost_usd'] for p in plugin),
                               sum(d['cost_usd'] for d in days if d['date'] == '2026-10-05'))

    def test_agent_time_is_listed_per_day_project_and_kind(self):
        d = self.report('--all', '--no-git')
        rows = [a for a in d['agent_activity'] if a['date'] == '2026-11-04']
        self.assertEqual([(a['kind'], a['intervals']) for a in rows], [('main', [[1200, 1205]])])
        minutes = sum(z - a for row in d['agent_activity'] for a, z in row['intervals'])
        self.assertAlmostEqual(minutes / 60, sum(w['hours_all'] for w in d['runs_weekly_total']),
                               delta=0.1)

    def test_landings_carry_the_day_they_landed(self):
        d = self.report()
        landed = {x['date']: x for x in d['landed_daily']}
        self.assertEqual((landed['2026-11-04']['prs'], landed['2026-11-04']['other_merges']), (1, 1))
        self.assertEqual(landed['2026-11-04']['project'], str(self.repo))
        self.assertEqual(sum(x['prs'] + x['other_merges'] for x in d['landed_daily']),
                         sum(w['landed'] for w in d['runs_weekly_total']))
        self.assertEqual(sum(x['commits'] for x in d['landed_daily']),
                         sum(w['commits'] for w in d['runs_weekly_total']))

    def test_no_git_has_no_landings(self):
        self.assertEqual(self.report('--all', '--no-git')['landed_daily'], [])


class BranchesAndSkills(unittest.TestCase):
    def report(self, *extra):
        with tempfile.TemporaryDirectory(prefix='cc-stats-branch-') as tmp:
            base = Path(tmp)
            for name, day in (('one', 5), ('two', 6)):
                t = Transcript(f'sess-{name}', f'/fixture/{name}', 'main')
                t.reply(at(day, 1, 0), f'm-{name}', attribution={'attributionSkill': 'sk'})
                t.reply(at(day, 1, 5), f'n-{name}')
                t.write(base / 'projects' / name / f'sess-{name}.jsonl')
            subprocess.run([str(BIN), '--no-quota', '--no-git', '--dir', str(base / 'projects'),
                            '--out', str(base / 'out'), '--all', '--tz', '+08:00', '--format', 'json',
                            *extra], capture_output=True, text=True, check=True)
            return json.loads((base / 'out/data.json').read_text())

    def test_the_same_branch_name_in_two_projects_is_two_rows(self):
        rows = self.report()['by_branch']
        self.assertEqual(sorted((b['project'], b['name']) for b in rows),
                         [('/fixture/one', 'main'), ('/fixture/two', 'main')])

    def test_merging_projects_merges_their_branches(self):
        rows = self.report('--merge', 'fixture=both')['by_branch']
        self.assertEqual([(b['project'], b['name'], b['messages']) for b in rows], [('both', 'main', 4)])

    def test_skill_cost_can_be_summed_for_any_day_range(self):
        d = self.report()
        day = [s['by_skill_usage']['sk'] for s in d['session_days'] if s['date'] == '2026-10-05']
        self.assertEqual((sum(u['messages'] for u in day), sum(u['tokens'] for u in day)), (1, 21700))
        total = sum(s.get('by_skill_usage', {}).get('sk', {}).get('cost_usd', 0) for s in d['session_days'])
        self.assertAlmostEqual(total, d['by_skill'][0]['cost_usd'])


if __name__ == '__main__':
    unittest.main()
