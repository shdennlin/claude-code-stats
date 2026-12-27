"""`--tz local` gives every timestamp the offset in force at that instant (daylight saving)."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from usage_regression import assistant

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / os.environ.get('CC_STATS_BIN', 'target/debug/cc-stats')


class DaylightSaving(unittest.TestCase):
    def report(self, stamps, *args, zone='America/New_York'):
        with tempfile.TemporaryDirectory(prefix='cc-stats-tz-') as tmp:
            base = Path(tmp)
            for i, stamp in enumerate(stamps):
                path = base / f'projects/p/s{i // 2}.jsonl'
                path.parent.mkdir(parents=True, exist_ok=True)
                with path.open('a') as f:
                    f.write(json.dumps(assistant(f'm{i}', stamp, request=f'r{i}')) + '\n')
            subprocess.run([str(BIN), '--no-quota', '--no-git', '--all', '--dir', str(base / 'projects'),
                            '--out', str(base / 'out'), '--format', 'json', *args],
                           capture_output=True, text=True, check=True, env={**os.environ, 'TZ': zone})
            return json.loads((base / 'out/data.json').read_text())

    def test_winter_and_summer_events_land_on_their_own_local_day_and_hour(self):
        r = self.report(['2026-01-15T04:30:00Z', '2026-01-15T04:31:00Z',
                         '2026-07-15T04:30:00Z', '2026-07-15T04:31:00Z'])
        days = {d['date']: d for d in r['session_days']}
        self.assertEqual(sorted(days), ['2026-01-14', '2026-07-15'])
        self.assertEqual([h for h, v in enumerate(days['2026-01-14']['by_hour']) if v], [23])
        self.assertEqual([h for h, v in enumerate(days['2026-07-15']['by_hour']) if v], [0])
        self.assertTrue(days['2026-01-14']['start'].endswith('-05:00'))
        self.assertTrue(days['2026-07-15']['start'].endswith('-04:00'))
        offsets = [o for _, o in r['summary']['tz_offsets']]
        self.assertEqual(offsets[:2], [-5 * 3600, -4 * 3600])

    def test_the_skipped_hour_adds_no_time(self):
        # 01:55 EST to 03:05 EDT is ten minutes of work
        r = self.report(['2026-03-08T06:55:00Z', '2026-03-08T07:05:00Z'])
        self.assertEqual(r['summary']['active_sec'], 600)
        self.assertEqual(r['activity'][0]['intervals'], [[115, 120], [180, 185]])

    def test_the_repeated_hour_does_not_crash(self):
        r = self.report(['2026-11-01T05:55:00Z', '2026-11-01T06:05:00Z'])
        self.assertEqual(r['summary']['active_sec'], 600)

    def test_a_fixed_offset_stays_fixed(self):
        r = self.report(['2026-01-15T04:30:00Z', '2026-07-15T04:30:00Z'], '--tz', '-05:00')
        self.assertEqual(sorted(d['date'] for d in r['session_days'] if d['messages']),
                         ['2026-01-14', '2026-07-14'])
        self.assertEqual(r['summary']['tz_offset'], '-05:00')


if __name__ == '__main__':
    unittest.main()
