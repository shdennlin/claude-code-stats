"""Spending Claude Code recorded (`cost-state`) that no assistant line accounts for."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from usage_regression import assistant

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / os.environ.get('CC_STATS_BIN', 'target/debug/cc-stats')
ONE = 0.00125  # what one `assistant()` line costs


def recorded(total):
    return {'type': 'cost-state', 'sessionId': 's', 'totalCostUSD': total, 'modelUsage': {}}


def reply(mid, day=2):
    return assistant(mid, f'2026-10-{day:02}T01:00:00Z', request=f'req-{mid}')


class Unattributed(unittest.TestCase):
    def report(self, files, *args):
        with tempfile.TemporaryDirectory(prefix='cc-stats-reconcile-') as tmp:
            base = Path(tmp)
            for name, rows in files.items():
                path = base / 'projects' / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(''.join(json.dumps(r) + '\n' for r in rows))
            subprocess.run([str(BIN), '--no-quota', '--no-git', '--dir', str(base / 'projects'),
                            '--out', str(base / 'out'), '--tz', '+08:00', '--format', 'json',
                            *(args or ['--all'])], capture_output=True, text=True, check=True)
            return json.loads((base / 'out/data.json').read_text())

    def test_the_shortfall_is_listed_on_the_last_day_and_not_added_to_cost(self):
        r = self.report({'p/s.jsonl': [reply('a', 2), reply('b', 3), recorded(0.5),
                                       recorded(1.0)]})
        self.assertAlmostEqual(r['summary']['cost_usd'], 2 * ONE)
        self.assertAlmostEqual(r['summary']['unattributed_usd'], 1.0 - 2 * ONE)
        self.assertAlmostEqual(r['sessions'][0]['unattributed_usd'], 1.0 - 2 * ONE)
        by_day = {d['date']: d['unattributed_usd'] for d in r['session_days']}
        self.assertEqual(by_day['2026-10-02'], 0)
        self.assertAlmostEqual(by_day['2026-10-03'], 1.0 - 2 * ONE)

    def test_subagent_spending_is_part_of_the_recorded_total(self):
        sub = [dict(reply('c'), sessionId='s', isSidechain=True)]
        r = self.report({'p/s.jsonl': [reply('a'), recorded(1.0)],
                         'p/s/subagents/agent-x.jsonl': sub})
        self.assertAlmostEqual(r['summary']['unattributed_usd'], 1.0 - 2 * ONE)

    def test_nothing_is_reported_without_a_record_or_when_ours_is_higher(self):
        for rows in ([reply('a')], [reply('a'), recorded(0.0001)]):
            self.assertEqual(self.report({'p/s.jsonl': rows})['summary']['unattributed_usd'], 0)

    def test_a_forked_session_is_left_alone(self):
        history = reply('a')
        r = self.report({'p/s.jsonl': [history, recorded(1.0)],
                         'p/t.jsonl': [history, reply('b'), recorded(1.0)]})
        self.assertEqual(r['summary']['unattributed_usd'], 0)

    def test_a_session_cut_by_the_window_is_left_alone(self):
        rows = [reply('a', 2), reply('b', 9), recorded(1.0)]
        r = self.report({'p/s.jsonl': rows}, '--from', '2026-10-05')
        self.assertEqual(r['summary']['unattributed_usd'], 0)


if __name__ == '__main__':
    unittest.main()
