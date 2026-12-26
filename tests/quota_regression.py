"""Quota wiring, end to end: run after cargo build (no third-party dependencies)."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / os.environ.get('CC_STATS_BIN', 'target/debug/cc-stats')
ARCHIVE = '.local/share/cc-stats/quota-history.jsonl'


class QuotaRegression(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='cc-stats-quota-')
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        (self.home / 'projects/p').mkdir(parents=True)

    def write_live(self):
        path = self.home / '.local/share/claude-rate-limits/history.jsonl'
        path.parent.mkdir(parents=True)
        now = int(time.time())
        rows = [{'ts': now - 600 + 60 * i, 'five_pct': i, 'five_reset': now + 3600,
                 'week_pct': pct, 'week_reset': now + 86400} for i, pct in enumerate([10, 12, 15])]
        path.write_text(''.join(json.dumps(r) + '\n' for r in rows))

    def run_report(self, *args):
        r = subprocess.run([str(BIN), '--dir', str(self.home / 'projects'), '--out', str(self.home / 'out'),
                            '--all', '--tz', 'UTC', '--format', 'json', *args],
                           capture_output=True, text=True, env={**os.environ, 'HOME': str(self.home)})
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads((self.home / 'out/data.json').read_text()), r.stderr

    def test_live_history_reaches_report_and_archive(self):
        self.write_live()
        data, _ = self.run_report()
        self.assertEqual(sum(i['pct'] for i in data['quota']['series']['week']), 5)
        self.assertEqual(len((self.home / ARCHIVE).read_text().splitlines()), 6)

    def test_project_filter_marks_costs_incomplete(self):
        self.write_live()
        self.assertTrue(self.run_report()[0]['quota']['costs_complete'])
        self.assertFalse(self.run_report('--project', 'p')[0]['quota']['costs_complete'])

    def test_missing_sources_still_builds_without_warnings(self):
        data, stderr = self.run_report()
        self.assertEqual(data['quota']['series'], {})
        self.assertTrue(data['quota']['notes'])
        self.assertNotIn('warning: quota:', stderr)
        self.assertNotIn(str(self.home), ' '.join(data['quota']['notes']))

    def test_the_forecast_is_part_of_the_report(self):
        self.write_live()
        forecast = self.run_report()[0]['quota']['forecast']
        self.assertEqual((forecast['level'], forecast['method']), (15, 'pace'))

    def test_quota_only_archives_and_writes_no_report(self):
        self.write_live()
        r = subprocess.run([str(BIN), '--quota-only', '--dir', str(self.home / 'nowhere'),
                            '--out', str(self.home / 'out')], capture_output=True, text=True,
                           env={**os.environ, 'HOME': str(self.home)})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stdout, 'quota: week 15% · 5h 2% · fable -\n')
        self.assertEqual(len((self.home / ARCHIVE).read_text().splitlines()), 6)
        self.assertFalse((self.home / 'out').exists())

    def test_no_quota_and_anonymize_touch_nothing(self):
        self.write_live()
        for flag in ('--no-quota', '--anonymize'):
            data, _ = self.run_report(flag)
            self.assertNotIn('quota', data, flag)
            self.assertFalse((self.home / ARCHIVE).exists(), flag)


if __name__ == '__main__':
    unittest.main()
