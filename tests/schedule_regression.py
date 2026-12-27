"""`cc-stats schedule`, against a temporary HOME and a fake launchctl: nothing is ever loaded."""
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / os.environ.get('CC_STATS_BIN', 'target/debug/cc-stats')
QUOTA = 'io.github.shdennlin.cc-stats.quota'
REPORT = 'io.github.shdennlin.cc-stats.report'


class Schedule(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='cc-stats-schedule-')
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.log = self.home / 'launchctl.log'
        fake = self.home / 'launchctl'
        fake.write_text(f'#!/bin/sh\necho "$@" >> "{self.log}"\n')
        fake.chmod(0o755)
        self.env = {**os.environ, 'HOME': str(self.home), 'CC_STATS_LAUNCHCTL': str(fake),
                    'CC_STATS_PLATFORM': 'macos'}
        self.agents = self.home / 'Library/LaunchAgents'

    def schedule(self, *args, ok=True, **env):
        r = subprocess.run([str(BIN), 'schedule', *args], capture_output=True, text=True,
                           cwd=self.home, env={**self.env, **env})
        self.assertEqual(r.returncode == 0, ok, r.stderr)
        return r.stdout + r.stderr

    def plist(self, label):
        with open(self.agents / f'{label}.plist', 'rb') as f:
            return plistlib.load(f)

    def test_install_writes_both_agents_with_absolute_paths_and_loads_them(self):
        self.schedule('install', '--every-hours', '2', '--report-daily', '07:30', '--',
                      '--out', 'reports', '--merge', 'a&b=<Team "A">', '--tz', '+08:00', '--days', '30')
        quota, report = self.plist(QUOTA), self.plist(REPORT)
        self.assertEqual(quota['StartInterval'], 7200)
        self.assertEqual(quota['ProgramArguments'][1:], ['--quota-only'])
        self.assertTrue(Path(quota['ProgramArguments'][0]).is_absolute())
        self.assertEqual(report['StartCalendarInterval'], {'Hour': 7, 'Minute': 30})
        args = report['ProgramArguments']
        self.assertEqual(args[args.index('--merge') + 1], 'a&b=<Team "A">')
        self.assertEqual(args[args.index('--out') + 1], str(self.home / 'reports'))
        self.assertEqual(args[args.index('--dir') + 1], str(self.home / '.claude/projects'))
        self.assertEqual(args.count('--out'), 1)
        self.assertIn('--days', args)
        self.assertIn(f'load -w {self.agents / (REPORT + ".plist")}', self.log.read_text())

    def test_installing_again_replaces_and_drops_the_daily_report_when_not_asked_for(self):
        self.schedule('install', '--report-daily', '07:30')
        self.schedule('install', '--every-hours', '3')
        self.assertEqual(sorted(p.name for p in self.agents.iterdir()), [f'{QUOTA}.plist'])
        self.assertEqual(self.plist(QUOTA)['StartInterval'], 3 * 3600)

    def test_status_and_uninstall_touch_only_our_own_agents(self):
        self.agents.mkdir(parents=True)
        (self.agents / 'com.example.other.plist').write_text('<plist/>')
        self.assertIn('not installed', self.schedule('status'))
        self.schedule('install', '--report-daily', '07:30')
        out = self.schedule('status')
        self.assertIn(QUOTA, out)
        self.assertIn(REPORT, out)
        self.schedule('uninstall')
        self.assertEqual([p.name for p in self.agents.iterdir()], ['com.example.other.plist'])

    def test_other_platforms_get_cron_lines_and_no_files(self):
        out = self.schedule('install', '--report-daily', '07:30', '--', '--merge', "it's=x",
                            CC_STATS_PLATFORM='linux')
        self.assertIn('0 * * * *', out)
        self.assertIn('30 7 * * *', out)
        self.assertIn('--quota-only', out)
        self.assertIn("'it'\\''s=x'", out)
        self.assertFalse(self.agents.exists())
        self.assertFalse(self.log.exists())

    def test_cron_lines_for_intervals_of_a_day_or_more(self):
        for hours, line in (('5', '0 */5 * * *'), ('24', '0 0 * * *'), ('48', '0 0 */2 * *'), ('168', '0 0 * * 0')):
            out = self.schedule('install', '--every-hours', hours, CC_STATS_PLATFORM='linux')
            self.assertIn(line + ' ', out, hours)
        out = self.schedule('install', '--every-hours', '36', ok=False, CC_STATS_PLATFORM='linux')
        self.assertIn('cron cannot', out)
        self.assertNotIn('--quota-only', out)

    def test_nonsense_is_refused_before_anything_is_written(self):
        for bad in (['--report-daily', '25:00'], ['--every-hours', '0'],
                    ['--', '--no-such-flag'], ['--', '--quota-only']):
            self.schedule('install', *bad, ok=False)
        self.assertFalse(self.agents.exists())


if __name__ == '__main__':
    unittest.main()
