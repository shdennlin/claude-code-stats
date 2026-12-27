#!/usr/bin/env python3
"""Write a small synthetic `~/.claude/projects` tree into the directory given as argv[1].

Everything is invented. The names marked "secret" exist so the anonymisation test can
assert that none of them survive; the project with markup in its name checks escaping.
"""
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

XSS_PROJECT = '/fixture/secretroot/<img src=x onerror=alert(1)>'
ALPHA = '/fixture/secretroot/alpha-secretproj'
BETA = '/fixture/secretroot/beta-secretproj'
SECRETS = ('secretroot', 'secretproj', 'secretbranch', 'secretskill', 'secretplugin',
           'secretserver', 'secrettool', 'secretcmd', 'secret title', 'secret prompt')


def stamp(t):
    return t.strftime('%Y-%m-%dT%H:%M:%S.000Z')


def at(day, hour, minute=0):
    return datetime(2026, 10, day, hour, minute, tzinfo=timezone.utc)


class Transcript:
    def __init__(self, session, cwd, branch, sidechain=False):
        self.session, self.cwd, self.branch, self.sidechain = session, cwd, branch, sidechain
        self.rows, self.n = [], 0

    def add(self, typ, t, **extra):
        self.n += 1
        row = {'type': typ, 'uuid': f'{self.session}-{self.n}', 'sessionId': self.session,
               'cwd': self.cwd, 'gitBranch': self.branch, 'timestamp': stamp(t),
               'isSidechain': self.sidechain, **extra}
        self.rows.append(row)
        return row

    def prompt(self, t, text='secret prompt'):
        return self.add('user', t, message={'role': 'user', 'content': text})

    def command(self, t, name):
        return self.prompt(t, f'<command-name>/{name}</command-name>\n<command-args></command-args>')

    def reply(self, t, mid, output=200, model='claude-opus-5', tools=(), lines=1, stop='end_turn',
              attribution=None):
        usage = {'input_tokens': 1000, 'output_tokens': output, 'cache_read_input_tokens': 20000,
                 'cache_creation_input_tokens': 500}
        content = [{'type': 'tool_use', 'id': tid, 'name': name, 'input': inp}
                   for tid, name, inp in tools] or [{'type': 'text', 'text': 'ok'}]
        for i in range(lines):  # one streamed response can span several transcript lines
            self.add('assistant', t + timedelta(seconds=i), requestId=f'req-{mid}',
                     message={'id': mid, 'model': model, 'content': content, 'usage': usage,
                              'stop_reason': stop}, **(attribution or {}))

    def result(self, t, tool_id, background_agent=None):
        extra = {}
        if background_agent:
            extra['toolUseResult'] = {'isAsync': True, 'status': 'async_launched',
                                      'agentId': background_agent}
        return self.add('user', t, message={'role': 'user', 'content': [
            {'type': 'tool_result', 'tool_use_id': tool_id, 'content': 'ok'}]}, **extra)

    def turn_duration(self, t, seconds):
        self.add('system', t, subtype='turn_duration', durationMs=seconds * 1000)

    def write(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(''.join(json.dumps(r) + '\n' for r in self.rows))


def build(root):
    root = Path(root)

    # Alpha: foreground and background sub-agents, custom names, turn_duration, cost-state.
    a = Transcript('sess-alpha-main', ALPHA, 'feat/secretbranch')
    a.rows.append({'type': 'custom-title', 'customTitle': 'secret title', 'sessionId': a.session})
    a.prompt(at(5, 1, 0))
    skill = {'attributionSkill': 'secretskill', 'attributionPlugin': 'secretplugin'}
    a.reply(at(5, 1, 1), 'a1', lines=2, attribution=skill, stop='tool_use',
            tools=[('tu-skill', 'Skill', {'skill': 'secretskill'}),
                   ('tu-mcp', 'mcp__secretserver__secrettool', {}),
                   ('tu-fg', 'Agent', {'subagent_type': 'general-purpose'})])
    a.result(at(5, 1, 2), 'tu-skill')
    a.result(at(5, 1, 2), 'tu-mcp')
    a.result(at(5, 1, 21), 'tu-fg')
    a.reply(at(5, 1, 22), 'a2', stop='tool_use',
            tools=[('tu-bg', 'Agent', {'subagent_type': 'general-purpose', 'run_in_background': True})])
    a.result(at(5, 1, 22), 'tu-bg', background_agent='bg1')
    a.reply(at(5, 1, 40), 'a3')
    a.turn_duration(at(5, 1, 40), 2400)
    a.command(at(5, 2, 40), 'secretcmd')
    a.reply(at(5, 2, 45), 'a4', model='claude-fable-5-2')
    a.turn_duration(at(5, 2, 45), 300)
    a.rows.append({'type': 'cost-state', 'sessionId': a.session, 'totalCostUSD': 5.0,
                   'modelUsage': {'claude-opus-5': {'costUSD': 5.0, 'webSearchRequests': 0}}})
    a.write(root / '-alpha' / 'sess-alpha-main.jsonl')

    subs = root / '-alpha' / 'sess-alpha-main' / 'subagents'
    for name, start, minutes, parent in (('fg1', at(5, 1, 3), 17, 'tu-fg'), ('bg1', at(5, 1, 23), 15, 'tu-bg')):
        s = Transcript('sess-alpha-main', ALPHA, 'feat/secretbranch', sidechain=True)
        s.n = 100 if name == 'fg1' else 200
        s.prompt(start)
        s.reply(start + timedelta(minutes=minutes // 2), f'{name}-1', model='claude-haiku-5-5')
        s.reply(start + timedelta(minutes=minutes), f'{name}-2', model='claude-haiku-5-5')
        s.write(subs / f'agent-{name}.jsonl')
    w = Transcript('sess-alpha-main', ALPHA, 'feat/secretbranch', sidechain=True)
    w.n = 300
    w.prompt(at(5, 1, 5))
    w.reply(at(5, 1, 15), 'wf1-1', model='claude-haiku-5-5')
    w.write(subs / 'workflows' / 'wf_one' / 'agent-wf1.jsonl')
    (subs / 'workflows' / 'wf_one' / 'journal.jsonl').write_text('{"type":"started"}\n')

    # Beta: runs in parallel with alpha, crosses local midnight (+08:00), has a compaction.
    b = Transcript('sess-beta-main', BETA, 'main')
    b.prompt(at(5, 1, 10))
    b.reply(at(5, 1, 20), 'b1')
    b.prompt(at(5, 15, 50))
    b.reply(at(5, 15, 58), 'b2')
    b.reply(at(5, 16, 8), 'b3')
    b.add('system', at(5, 16, 9), subtype='compact_boundary', content='Conversation compacted',
          compactMetadata={'trigger': 'auto', 'preTokens': 100000, 'postTokens': 9000})
    b.add('user', at(5, 16, 9), isCompactSummary=True,
          message={'role': 'user', 'content': 'secret prompt summary'})
    b.reply(at(5, 16, 12), 'b4')
    b.write(root / '-beta' / 'sess-beta-main.jsonl')

    # A resumed copy of beta that sorts BEFORE the original and adds one new exchange.
    r = Transcript('sess-beta-copy', BETA, 'main')
    r.rows = [dict(row, sessionId='sess-beta-copy') for row in b.rows]
    r.n = 900
    r.prompt(at(12, 2, 0))
    r.reply(at(12, 2, 5), 'b5')
    r.write(root / '-beta' / 'aaa-sess-beta-copy.jsonl')

    # A later week, and the project whose name is markup.
    x = Transcript('sess-xss-main', XSS_PROJECT, 'main')
    x.prompt(at(13, 3, 0))
    x.reply(at(13, 3, 7), 'x1')
    x.prompt(at(20, 3, 0))
    x.reply(at(20, 3, 30), 'x2', model='claude-sonnet-5-6')
    x.write(root / '-xss' / 'sess-xss-main.jsonl')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        sys.exit('usage: make_fixture.py <dir>')
    build(sys.argv[1])
