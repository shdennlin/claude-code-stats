#!/usr/bin/env python3
"""List the data.json fields that differ from the golden run. Prints paths and counts, no values.

usage: compare_golden.py <golden data.json> <new data.json>
"""
import json
import re
import sys
from collections import Counter

diffs, added = Counter(), Counter()


def walk(a, b, path):
    if isinstance(a, dict) and isinstance(b, dict):
        for k in a.keys() | b.keys():
            # keys that are names (projects, tools, …) collapse to '*', so none is ever printed
            name = k if re.fullmatch(r'[a-z][a-z0-9_]*', k) else '*'
            if k not in a:
                added[f'{path}.{name}'] += 1
            elif k not in b:
                diffs[f'{path}.{name} (removed)'] += 1
            else:
                walk(a[k], b[k], f'{path}.{name}')
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            diffs[f'{path} (length {len(a)} -> {len(b)})'] += 1
        for x, y in zip(a, b):
            walk(x, y, f'{path}[]')
    elif a != b:
        diffs[path] += 1


a, b = (json.load(open(p)) for p in sys.argv[1:3])
a['summary'].pop('generated_at', None)
b['summary'].pop('generated_at', None)
walk(a, b, '')
for title, c in (('changed', diffs), ('added', added)):
    print(f'{title}: {len(c)} field(s)')
    for k, n in sorted(c.items()):
        print(f'  {k}: {n}')
