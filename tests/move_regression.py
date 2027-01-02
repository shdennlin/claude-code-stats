"""`cc-stats move`, against a temporary HOME and a temporary projects dir: no real history is read."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
BIN = ROOT / os.environ.get('CC_STATS_BIN', 'target/debug/cc-stats')
sys.path.insert(0, str(ROOT / 'tests/fixtures'))
import make_fixture  # noqa: E402

OLD, NEW = '/fixture/work/temp-name', '/fixture/work/final.name'
HOUR_AGO = time.time() - 3600


def folder(path):
    return re.sub(r'[^A-Za-z0-9]', '-', path)


class Move(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix='cc-stats-move-')
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        self.projects = self.home / 'claude/projects'
        self.projects.mkdir(parents=True)
        self.moves = self.home / '.local/share/cc-stats/moves'

    def put(self, project, rel, text, mtime=HOUR_AGO):
        p = self.projects / folder(project) / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)
        os.utime(p, (mtime, mtime))
        return p

    def session(self, project, sid, cwd=None, day=5):
        t = make_fixture.Transcript(sid, cwd or project, 'main')
        t.prompt(make_fixture.at(day, 1, 0))
        t.reply(make_fixture.at(day, 1, 2), f'm-{sid}')
        return self.put(project, f'{sid}.jsonl', ''.join(json.dumps(r) + '\n' for r in t.rows))

    def cli(self, *args, ok=True):
        r = subprocess.run([str(BIN), *args], capture_output=True, text=True, cwd=self.home,
                           env={**os.environ, 'HOME': str(self.home)})
        self.assertEqual(r.returncode == 0, ok, r.stdout + r.stderr)
        return r.stdout + r.stderr

    def move(self, *args, ok=True):
        return self.cli('move', '--dir', str(self.projects), *args, ok=ok)

    def tree(self):
        return {str(p.relative_to(self.projects)): (p.read_bytes(), int(p.stat().st_mtime))
                for p in sorted(self.projects.rglob('*')) if p.is_file()}

    def undo_id(self, out):
        return re.search(r'move --undo (\S+)', out).group(1)

    def undo(self, out):
        return self.cli('move', '--undo', self.undo_id(out))

    def report(self, *args):
        self.cli('--no-quota', '--no-git', '--all', '--dir', str(self.projects), '--out',
                 str(self.home / 'out'), '--format', 'json', *args)
        return json.loads((self.home / 'out/data.json').read_text())

    def test_preview_changes_nothing(self):
        self.session(OLD, 's1')
        before = self.tree()
        out = self.move(OLD, NEW)
        self.assertIn('s1', out)
        self.assertIn('--apply', out)
        self.assertEqual(self.tree(), before)
        self.assertFalse(self.moves.exists())

    def test_apply_moves_sessions_attachments_and_memory_and_undo_restores_them(self):
        self.session(OLD, 's1')
        self.put(OLD, 's1/subagents/agent-a.jsonl', '{}\n')
        self.put(OLD, 's1.jsonl.superseded-1', 'older')
        self.put(OLD, 'memory/MEMORY.md', 'index')
        self.session(NEW, 's2')
        before = self.tree()
        out = self.move(OLD, NEW, '--apply')
        after = self.tree()
        self.assertFalse((self.projects / folder(OLD)).exists())
        want = {k.replace(folder(OLD), folder(NEW)): v for k, v in before.items()}
        self.assertEqual(after, want)  # contents and times are untouched
        self.assertEqual(self.moves.stat().st_mode & 0o777, 0o700)
        self.undo(out)
        self.assertEqual(self.tree(), before)

    def test_identical_copies_are_kept_once_and_undo_brings_the_second_back(self):
        text = self.session(OLD, 's1').read_text()
        self.put(NEW, 's1.jsonl', text, HOUR_AGO - 50)
        before = self.tree()
        out = self.move(OLD, NEW, '--apply')
        self.assertEqual(list(self.tree()), [f'{folder(NEW)}/s1.jsonl'])
        self.undo(out)
        self.assertEqual(self.tree(), before)

    def test_a_different_session_stays_whole_while_the_rest_moves(self):
        self.session(OLD, 's1')
        self.put(OLD, 's1/tool-results/only-here.txt', 'x')
        self.put(NEW, 's1.jsonl', 'something else\n')
        self.session(OLD, 's2')
        before = self.tree()
        out = self.move(OLD, NEW, '--apply')
        after = self.tree()
        self.assertRegex(out, r's1 .*differ')
        for k in before:
            if '/s1' in k:
                self.assertEqual(after[k], before[k])
        self.assertIn(f'{folder(NEW)}/s2.jsonl', after)
        self.assertNotIn(f'{folder(OLD)}/s2.jsonl', after)

    def test_conflicting_memory_is_left_alone_as_a_whole(self):
        self.session(OLD, 's1')
        self.put(OLD, 'memory/MEMORY.md', 'old index')
        self.put(OLD, 'memory/fact.md', 'fact')
        self.put(NEW, 'memory/MEMORY.md', 'new index')
        out = self.move(OLD, NEW, '--apply')
        self.assertIn('memory/MEMORY.md', out)
        after = self.tree()
        self.assertIn(f'{folder(OLD)}/memory/fact.md', after)
        self.assertNotIn(f'{folder(NEW)}/memory/fact.md', after)
        self.assertEqual(after[f'{folder(NEW)}/memory/MEMORY.md'][0], b'new index')

    def test_running_and_just_changed_sessions_are_skipped(self):
        self.session(OLD, 'running')
        self.put(OLD, 'memory/MEMORY.md', 'index')
        self.session(OLD, 'stale-record')
        fresh = self.session(OLD, 'fresh')
        os.utime(fresh)
        live = self.home / 'claude/sessions'
        live.mkdir()
        (live / '1.json').write_text(json.dumps({'pid': os.getpid(), 'sessionId': 'running', 'cwd': OLD}))
        dead = subprocess.Popen(['true'])
        dead.wait()
        (live / '2.json').write_text(json.dumps({'pid': dead.pid, 'sessionId': 'stale-record', 'cwd': OLD}))
        self.move(OLD, NEW, '--apply')
        after = self.tree()
        for name in ('running.jsonl', 'fresh.jsonl', 'memory/MEMORY.md'):
            self.assertIn(f'{folder(OLD)}/{name}', after)
        self.assertIn(f'{folder(NEW)}/stale-record.jsonl', after)

    def test_several_sources_join_one_destination(self):
        other = '/fixture/work/other'
        self.session(OLD, 's1')
        self.session(other, 's2')
        self.put(OLD, 'same.jsonl', 'one\n')
        self.put(other, 'same.jsonl', 'two\n')
        out = self.move(OLD, other, NEW, '--apply')
        after = self.tree()
        self.assertEqual(sorted(after), sorted([f'{folder(NEW)}/s1.jsonl', f'{folder(NEW)}/s2.jsonl',
                                                f'{folder(NEW)}/same.jsonl', f'{folder(other)}/same.jsonl']))
        self.assertRegex(out, r'same .*differ')

    def test_undo_keeps_what_was_added_after_the_move(self):
        self.session(OLD, 's1')
        out = self.move(OLD, NEW, '--apply')
        moved = self.projects / folder(NEW) / 's1.jsonl'
        grown = moved.read_text() + '{"type":"note"}\n'
        moved.write_text(grown)
        os.utime(moved, (HOUR_AGO, HOUR_AGO))
        self.undo(out)
        self.assertEqual((self.projects / folder(OLD) / 's1.jsonl').read_text(), grown)

    def test_undo_never_overwrites_and_can_be_finished_later(self):
        self.session(OLD, 's1')
        self.session(OLD, 's2')
        out = self.move(OLD, NEW, '--apply')
        blocker = self.put(OLD, 's1.jsonl', 'new work\n')
        said = self.cli('move', '--undo', self.undo_id(out), ok=False)
        self.assertIn('s1.jsonl', said)
        self.assertEqual(blocker.read_text(), 'new work\n')
        self.assertTrue((self.projects / folder(NEW) / 's1.jsonl').exists())
        self.assertTrue((self.projects / folder(OLD) / 's2.jsonl').exists())
        blocker.unlink()
        self.undo(out)
        self.assertEqual(len(self.tree()), 2)
        self.assertIn('already undone', self.cli('move', '--undo', self.undo_id(out), ok=False))

    def test_moves_that_build_on_each_other_are_undone_last_first(self):
        last = '/fixture/work/last'
        self.session(OLD, 's1')
        before = self.tree()
        first = self.move(OLD, NEW, '--apply')
        second = self.move(NEW, last, '--apply')
        moved = self.tree()
        said = self.cli('move', '--undo', self.undo_id(first), ok=False)
        self.assertIn(f'last move first: cc-stats move --undo {self.undo_id(second)}', said.replace(str(BIN), 'cc-stats'))
        self.assertEqual(self.tree(), moved)  # refused before anything was touched
        self.undo(second)
        self.undo(first)
        self.assertEqual(self.tree(), before)

    def test_a_round_trip_can_be_undone(self):
        self.session(OLD, 's1')
        before = self.tree()
        there = self.move(OLD, NEW, '--apply')
        back = self.move(NEW, OLD, '--apply')
        self.undo(back)
        self.undo(there)
        self.assertEqual(self.tree(), before)

    def test_paths_that_share_a_folder_are_refused(self):
        self.session('/fixture/a-b', 's1')
        before = self.tree()
        self.assertIn('same history folder', self.move('/fixture/a-b', '/fixture/a.b', '--apply', ok=False))
        self.move('/fixture/a-b', '/fixture/a-b/', '--apply', ok=False)
        # on a case-insensitive disk both names open one folder: nothing may be taken for a duplicate
        if (self.projects / folder('/fixture/A-B')).exists():
            self.move('/fixture/a-b', '/fixture/A-B', '--apply', ok=False)
        self.assertEqual(self.tree(), before)

    def test_sessions_of_another_project_in_the_same_folder_stay(self):
        self.session('/fixture/a-b', 'mine')
        self.session('/fixture/a-b', 'theirs', cwd='/fixture/a/b')
        self.put('/fixture/a-b', 'memory/MEMORY.md', 'shared')
        self.move('/fixture/a-b', NEW, '--apply')
        self.assertEqual(sorted(self.tree()), sorted([f'{folder(NEW)}/mine.jsonl', '-fixture-a-b/theirs.jsonl',
                                                      '-fixture-a-b/memory/MEMORY.md']))

    def test_symbolic_links_are_not_followed(self):
        self.session(OLD, 's1')
        outside = self.home / 'outside.jsonl'
        outside.write_text('{}\n')
        (self.projects / folder(OLD) / 'link.jsonl').symlink_to(outside)
        self.move(OLD, NEW, '--apply')
        self.assertTrue((self.projects / folder(OLD) / 'link.jsonl').is_symlink())
        (self.projects / folder('/fixture/ln')).symlink_to(self.projects / folder(NEW))
        self.move('/fixture/ln', OLD, '--apply', ok=False)
        self.move(OLD, '/fixture/ln', '--apply', ok=False)

    def test_bad_input(self):
        self.move(OLD, NEW, ok=False)  # no history there
        self.move(OLD, ok=False)
        self.move('/' + 'x' * 250, NEW, ok=False)
        self.move('/fixture/../etc', NEW, ok=False)
        self.cli('move', '--undo', '../../x', ok=False)
        self.cli('move', '--undo', 'nope', ok=False)

    def test_report_names_the_folder_after_its_own_path(self):
        # the moved session sorts first, and its lines still carry the old path
        self.session(OLD, 'a-old')
        self.session(NEW, 'b-new')
        self.move(OLD, NEW, '--apply')
        self.assertEqual([p['name'] for p in self.report()['projects']], [NEW])

    def test_report_names_a_folder_that_only_holds_moved_sessions(self):
        self.session(OLD, 's1')
        out = self.move(OLD, NEW, '--apply')
        self.assertEqual([p['name'] for p in self.report()['projects']], [NEW])
        self.undo(out)
        self.assertEqual([p['name'] for p in self.report()['projects']], [OLD])

    def test_report_lists_real_paths_for_the_viewer_but_not_when_anonymized(self):
        self.session(OLD, 's1')
        self.session(NEW, 's2')
        h = self.report('--merge', 'temp-name=final')['history']
        self.assertEqual(h['folders'], [{'path': NEW, 'sessions': 1}, {'path': OLD, 'sessions': 1}])
        self.assertEqual(h['dir'], str(self.projects))
        self.assertEqual(h['command'], str(BIN))
        self.assertNotIn('history', self.report('--anonymize'))

    def test_report_holds_no_path_of_a_project_it_leaves_out(self):
        self.session(OLD, 's1', day=5)
        self.session(NEW, 's2', day=20)
        for args in (('--project', 'final'), ('--from', '2026-10-15')):
            report = self.report(*args)
            self.assertEqual([f['path'] for f in report['history']['folders']], [NEW], args)
            self.assertNotIn('temp-name', json.dumps(report), args)


if __name__ == '__main__':
    unittest.main()
