#!/usr/bin/env python3
"""Percentage change of the headline totals between two runs. Prints ratios and counts only.

usage: measure_totals.py <before data.json> <after data.json>
"""
import json
import sys


def totals(path):
    d = json.load(open(path))
    s = d['summary']
    weeks = d['runs_weekly_total']
    return {
        'sessions': s['sessions'],
        'events': s['messages'],
        'active sum': s['active_sec'],
        'active union': s['active_sec_union'],
        'tool uses': sum(t['count'] for t in d['by_tool']),
        'cost': s['cost_usd'],
        'tokens': sum(v for k, v in s['tokens'].items() if k != 'iterations'),
        'runs': len(d['runs']),
        'run hours': sum(r['dur_sec'] for r in d['runs']) / 3600,
        'agent hours': sum(w['hours_all'] for w in weeks),
        'sub-agent hours': sum(w['subagent_hours'] for w in weeks),
        'avg parallel': (sum(w['hours_all'] for w in weeks)
                         / max(sum(w['union_hours_all'] for w in weeks), 1e-9)),
        'peak parallel': max((w['peak_parallel_all'] for w in weeks), default=0),
        'merged PRs': sum(w['merged_prs'] for w in weeks),
        'other merges': sum(w['other_merges'] for w in weeks),
        'branch rows': len(d['by_branch']),
    }


a, b = totals(sys.argv[1]), totals(sys.argv[2])
counts = ('sessions', 'events', 'tool uses', 'runs', 'merged PRs', 'other merges', 'branch rows',
          'peak parallel')
for k in a:
    change = f'{(b[k] - a[k]) / a[k] * 100:+.2f}%' if a[k] else 'n/a'
    extra = f'  ({a[k]} -> {b[k]})' if k in counts else ''
    print(f'{k:16} {change}{extra}')
