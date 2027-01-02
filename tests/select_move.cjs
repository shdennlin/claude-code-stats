const vm = require('node:vm');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const ui = require('./ui_harness.cjs');

const context = vm.createContext({ console });
vm.runInContext(ui.read('js/select/move.js'), context);
const M = context.CC.select.move;
const plain = v => JSON.parse(JSON.stringify(v));
const data = { history: { command: 'cc-stats', dir: null, folders: [
  { path: '/w/new', sessions: 5 }, { path: '/w/old', sessions: 2 }, { path: '/w/old/api', sessions: 1 }, { path: '/w/old-v2', sessions: 1 }] } };

// a rule can move history only when it renames one real path to another
const rule = (pattern, label) => ({ pattern, label });
const can = (pattern, label, d = data) => plain(M.forRule(d, rule(pattern, label)));
assert.deepEqual(can('/w/old', '/w/new'), { sources: ['/w/old', '/w/old/api'], dest: '/w/new' });
assert.deepEqual(can('/w/new', '/w/new'), {});
assert.deepEqual(can('/w/new/', '/w/new'), {});
// a rule that groups a directory can gather what is below it, but not a neighbour like old-v2
assert.deepEqual(can('/w/old/', '/w/old'), { sources: ['/w/old/api'], dest: '/w/old' });
assert.deepEqual(can('old', '/w/new'), {});
assert.deepEqual(can('/w/old', 'New'), {});
assert.deepEqual(can('/w/gone', '/w/new'), { why: 'No sessions to move in this report.' });
// trailing slashes do not matter, and the destination is never its own source
assert.deepEqual(can('/w/old/', '/w/old/api/'), { sources: ['/w/old'], dest: '/w/old/api' });
// an anonymized report has no real paths
assert.deepEqual(can('/w/old', '/w/new', {}), {});

const cmd = (o, d = data) => M.command(d, { sources: ['/w/old'], dest: '/w/new', apply: false, ...o });
assert.equal(cmd({}), "cc-stats move \\\n  '/w/old' \\\n  '/w/new'");
assert.equal(cmd({ apply: true }), "cc-stats move --apply \\\n  '/w/old' \\\n  '/w/new'");
assert.equal(cmd({ sources: [] }), null);
assert.equal(cmd({ dest: '' }), null);
assert.equal(cmd({ dest: 'relative/path' }), null);
assert.equal(cmd({ sources: ['/w/new'] }), null);
assert.equal(cmd({ sources: ['/w/new', '/w/old'] }), cmd({}));
assert.equal(cmd({ dest: '~/new' }), "cc-stats move \\\n  '/w/old' \\\n  '~/new'");

// whatever a path contains, a real shell hands it over unchanged
const odd = "/w/it's $(touch x) `id` \"q\" \\ ; & 中文\nline";
const exe = { history: { command: '/opt/my tools/cc-stats', dir: '/back up', folders: [] } };
const text = cmd({ sources: [odd], apply: true }, exe);
const out = execFileSync('/bin/sh', ['-c', 'show() { printf "%s\\0" "$@"; }\n' + text.replace("'/opt/my tools/cc-stats'", 'show')]).toString();
assert.deepEqual(out.split('\0').slice(0, -1), ['move', '--apply', '--dir', '/back up', odd, '/w/new']);

console.log('move: ok');
