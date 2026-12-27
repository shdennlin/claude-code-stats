"""Parsing on several threads must not change a single byte of the report."""
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / os.environ.get('CC_STATS_BIN', 'target/debug/cc-stats')
sys.path.insert(0, str(ROOT / 'tests/fixtures'))
import make_fixture  # noqa: E402


def generate(threads):
    with tempfile.TemporaryDirectory(prefix='cc-stats-scan-') as tmp:
        base = Path(tmp)
        make_fixture.build(base / 'projects')
        # more files than threads, so the threads really do share the work
        for i in range(40):
            t = make_fixture.Transcript(f'sess-extra-{i:02}', make_fixture.BETA, 'main')
            t.prompt(make_fixture.at(21, 1, i))
            t.reply(make_fixture.at(21, 2, i), f'extra-{i}', output=100 + i)
            t.write(base / 'projects' / f'-extra{i % 7}' / f'sess-extra-{i:02}.jsonl')
        subprocess.run([str(BIN), '--no-quota', '--no-git', '--dir', str(base / 'projects'),
                        '--out', str(base / 'out'), '--all', '--tz', '+08:00'],
                       capture_output=True, text=True, check=True,
                       env={**os.environ, 'CC_STATS_THREADS': str(threads)})
        text = (base / 'out' / 'data.json').read_text()
        text = re.sub(r'"generated_at": "[^"]*"', '', text)
        return text.replace(str(base.resolve()), '').replace(str(base), '')


class Scan(unittest.TestCase):
    def test_thread_count_does_not_change_the_output(self):
        one = generate(1)
        self.assertIn('sess-extra-39', one)
        for threads in (8, 0, 'many'):
            self.assertEqual(generate(threads), one, threads)


if __name__ == '__main__':
    unittest.main()
