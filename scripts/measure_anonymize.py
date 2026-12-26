#!/usr/bin/env python3
"""Count identifying values that survive `--anonymize`. Prints counts only, never the values.

usage: measure_anonymize.py <plain data.json> <anonymised out dir>
"""
import json
import os
import sys
from pathlib import Path


def strings(value):
    if isinstance(value, dict):
        for k, v in value.items():
            yield k
            yield from strings(v)
    elif isinstance(value, list):
        for v in value:
            yield from strings(v)
    elif isinstance(value, str):
        yield value


plain = json.load(open(sys.argv[1]))
out = Path(sys.argv[2])
anon_text = (out / 'data.json').read_text()
anon = set(strings(json.loads(anon_text)))
public = {'main', 'master', 'develop', 'HEAD', ''}
private = {
    'projects': {p['name'] for p in plain['projects']},
    'branches': {b['name'] for b in plain['by_branch']} - public,
    'session ids': {s['session_id'] for s in plain['sessions']},
    'skills with a plugin prefix': {s['name'] for s in plain['by_skill'] if ':' in s['name']},
    'mcp tools': {t['name'] for t in plain['by_tool'] if t['name'].startswith('mcp__')
                  and not t['name'].startswith(('mcp__claude-in-chrome', 'mcp__ide', 'mcp__computer-use'))},
}
for name, values in private.items():
    print(f'{name}: {len(values & anon)} of {len(values)} still present')
home = os.path.expanduser('~')
for f in sorted(out.iterdir()):
    text = f.read_text()
    print(f'{f.name}: {text.count(home)} home-path occurrences')
