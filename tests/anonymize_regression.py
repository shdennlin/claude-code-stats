"""`--anonymize` leaves no path, project, branch, session id or custom name behind."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / os.environ.get('CC_STATS_BIN', 'target/debug/cc-stats')
sys.path.insert(0, str(ROOT / 'tests/fixtures'))
sys.path.insert(0, str(ROOT / 'tests'))
import make_fixture  # noqa: E402
import report_payload  # noqa: E402

OUTPUTS = ('data.json', 'daily.csv', 'projects.csv', 'sessions.csv', 'report.html')
# strings that only the fixture's own names and paths contain
PRIVATE = make_fixture.SECRETS + ('/fixture', 'sess-alpha', 'sess-beta', 'sess-xss',
                                  'agent-fg', 'agent-bg', 'agent-wf', 'private-proxy')


def generate(tmp, *args):
    base = Path(tmp)
    make_fixture.build(base / 'projects')
    odd = make_fixture.Transcript('sess-xss-proxy', make_fixture.BETA, 'main')
    odd.prompt(make_fixture.at(14, 1))
    odd.reply(make_fixture.at(14, 1, 5), 'p1', model='arn:private-proxy:123456/model')
    odd.write(base / 'projects' / '-beta' / 'sess-xss-proxy.jsonl')
    # a proxy may name its deployment like a Claude model
    named = make_fixture.Transcript('sess-xss-named', make_fixture.BETA, 'main')
    named.prompt(make_fixture.at(15, 1))
    named.reply(make_fixture.at(15, 1, 5), 'n1', model='claude-private-proxy')
    named.write(base / 'projects' / '-beta' / 'sess-xss-named.jsonl')
    subprocess.run([str(BIN), '--no-quota', '--no-git', '--dir', str(base / 'projects'), '--out',
                    str(base / 'out'), '--all', '--tz', '+08:00', *args],
                   capture_output=True, text=True, check=True)
    out = {name: (base / 'out' / name).read_text() for name in OUTPUTS}
    # the report's data is compressed: scan what it unpacks to, not just the file
    out['report.html payload'] = json.dumps(report_payload.decode(out['report.html']),
                                            ensure_ascii=False)
    return out


class Anonymize(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory(prefix='cc-stats-anon-') as tmp:
            cls.plain = generate(tmp)
        with tempfile.TemporaryDirectory(prefix='cc-stats-anon-') as tmp:
            cls.anon = generate(tmp, '--anonymize')
        cls.data = json.loads(cls.anon['data.json'])

    def test_fixture_really_contains_the_private_strings(self):
        everything = ''.join(self.plain.values())
        for word in ('secretroot', 'secretbranch', 'secretskill', 'secretserver', 'secretcmd',
                     'secretplugin', 'secret title', 'sess-alpha', 'private-proxy'):
            self.assertIn(word, everything, word)

    def test_no_private_string_in_any_output(self):
        for name, text in self.anon.items():
            found = [w for w in PRIVATE if w.lower() in text.lower()]
            self.assertEqual(found, [], name)

    def test_one_alias_per_name_everywhere(self):
        d = self.data
        projects = {p['name'] for p in d['projects']}
        self.assertTrue(all(p.startswith('project-') for p in projects), projects)
        self.assertEqual({s['project'] for s in d['sessions']}, projects)
        self.assertEqual({s['project'] for s in d['session_days']}, projects)
        self.assertEqual({k for day in d['daily'] for k in day['by_project']}, projects)
        self.assertEqual({k for day in d['daily'] for k in day['union_by_project']}, projects)
        self.assertLessEqual({r['project'] for r in d['runs']}, projects)
        self.assertEqual({a['project'] for a in d['activity']}, projects)
        self.assertEqual({a['project'] for a in d['agent_activity']}, projects)
        self.assertLessEqual({b['project'] for b in d['by_branch']}, projects)
        self.assertEqual({k for s in d['session_days'] for k in s.get('by_skill_usage', {})},
                         {s['name'] for s in d['by_skill']})
        plugins = {k for s in d['session_days'] for k in s.get('by_plugin_usage', {})}
        self.assertEqual(plugins, {p['name'] for p in d['by_plugin']})
        skill = d['by_skill'][0]['name']
        self.assertEqual(skill, 'skill-01')
        self.assertEqual({u['model'].split('-')[0] for u in d['summary']['unpriced']}, {'model'})
        self.assertIn(skill, {k for s in d['sessions'] for k in s['by_skill']})
        self.assertIn(skill, {k for p in d['projects'] for k in p['by_skill']})
        triggers = {t['name'] for t in d['by_trigger']}
        self.assertEqual(triggers, {r['trigger'] for r in d['runs']})
        self.assertEqual(triggers, {t['trigger'] for t in d['runs_weekly']})
        self.assertIn('command-01', triggers)

    def test_builtin_names_stay_readable(self):
        tools = {t['name'] for t in self.data['by_tool']}
        self.assertLessEqual({'Agent', 'Skill'}, tools)
        self.assertIn('mcp__mcp-01__tool-01', tools)
        self.assertEqual([m['name'] for m in self.data['by_mcp_server']], ['mcp-01'])
        self.assertIn('main', {b['name'] for b in self.data['by_branch']})
        self.assertIn('claude-opus-5', {m['name'] for m in self.data['by_model']})

    def test_a_bare_merge_pattern_is_not_a_label_to_keep(self):
        with tempfile.TemporaryDirectory(prefix='cc-stats-anon-') as tmp:
            out = generate(tmp, '--anonymize', '--merge', 'secretproj')
        for name, text in out.items():
            self.assertNotIn('secretproj', text.lower(), name)

    def test_merge_labels_are_kept(self):
        with tempfile.TemporaryDirectory(prefix='cc-stats-anon-') as tmp:
            out = generate(tmp, '--anonymize', '--merge', 'alpha=Project-A')
        names = {p['name'] for p in json.loads(out['data.json'])['projects']}
        self.assertIn('Project-A', names)


if __name__ == '__main__':
    unittest.main()
