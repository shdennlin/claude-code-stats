#!/usr/bin/env python3
"""Compare the two weekly-limit forecasts against what really happened.

usage: backtest_forecast.py [quota-history.jsonl]   (read only)

Runs the ignored `quota::tests::backtest` test, so it measures the shipped code. Prints counts and
errors in percentage points only.
"""
import os
import subprocess
import sys
from pathlib import Path

archive = Path(sys.argv[1] if len(sys.argv) > 1
               else '~/.local/share/cc-stats/quota-history.jsonl').expanduser()
if not archive.is_file():
    sys.exit(f'no quota archive at {archive}')
root = Path(__file__).resolve().parents[1]
run = subprocess.run(['cargo', 'test', '--release', 'quota::tests::backtest', '--', '--ignored',
                      '--nocapture'], cwd=root, env={**os.environ, 'CC_STATS_BACKTEST': str(archive)},
                     capture_output=True, text=True)
lines = [l for l in run.stdout.splitlines() if l.startswith(('evaluable', 'points', 'median'))]
print('\n'.join(lines) if lines else run.stderr)
sys.exit(run.returncode)
