const vm = require('node:vm');
const assert = require('node:assert/strict');
const ui = require('./ui_harness.cjs');

function load() {
  const context = vm.createContext({ console });
  for (const f of ['js/core/format.js', 'js/core/filters.js', 'js/core/state.js']) vm.runInContext(ui.read(f), context);
  return context.CC;
}
const data = latest => ({ summary: { earliest: '2026-09-01', latest, default_window_days: 90 } });
const storage = (initial = {}) => {
  const map = new Map(Object.entries(initial));
  return { getItem: k => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: k => map.delete(k), map };
};
const boot = (env = {}, latest = '2026-12-23') => {
  const CC = load();
  let hash = env.hash || '';
  CC.state.init(data(latest), { storage: env.storage === undefined ? storage() : env.storage, hash, setHash: h => { hash = h; } });
  return { CC, get: () => CC.state.get(), hash: () => hash };
};
const plain = v => JSON.parse(JSON.stringify(v));

// defaults come from --default-window-days
let s = boot();
assert.equal(s.get().preset, '3m');
assert.deepEqual([s.get().from, s.get().to], ['2026-09-25', '2026-12-23']);
assert.equal(s.get().tab, 'now');
assert.equal(s.get().projects, null);

// a preset is stored by name, so reopening next week gives the new week
const store = storage();
s = boot({ storage: store });
s.CC.state.set({ preset: 'this_week' });
assert.deepEqual([s.get().from, s.get().to], ['2026-12-21', '2026-12-23']);
assert.equal(boot({ storage: store }, '2026-12-30').get().from, '2026-12-28');

// custom dates survive, clamped to the data
s.CC.state.set({ from: '2026-10-01', to: '2026-10-05' });
assert.equal(s.get().preset, null);
assert.equal(boot({ storage: store }).get().from, '2026-10-01');
s = boot({ hash: '#timeline?r=2020-01-01..2030-01-01' });
assert.deepEqual([s.get().tab, s.get().from, s.get().to], ['timeline', '2026-09-01', '2026-12-23']);

// the hash carries tab, window and dimension, never a project name
s = boot();
s.CC.state.set({ tab: 'breakdown', dim: 'skill', metric: 'tokens', projects: ['secret-project'] });
assert.equal(s.hash(), '#breakdown?p=3m&dim=skill&metric=tokens');
const again = boot({ hash: s.hash() }).get();
assert.deepEqual([again.tab, again.dim, again.metric, again.preset], ['breakdown', 'skill', 'tokens', '3m']);
assert.equal(boot({ hash: '#nonsense?p=never' }).get().tab, 'now');

// what the old viewer saved is still read
s = boot({ storage: storage({ 'cc-stats-v1': JSON.stringify({ mergeRules: [{ pattern: 'a', label: 'b' }], omitRules: ['c'],
  allSelected: false, projects: ['b'], view: 'runs', avgBasis: 'filter_weekdays', runsMin: 9 }) }) });
assert.deepEqual(plain(s.get().mergeRules), [{ pattern: 'a', label: 'b' }]);
assert.deepEqual(plain(s.get().omitRules), ['c']);
assert.deepEqual(plain(s.get().projects), ['b']);
assert.equal(s.get().tab, 'runs');
assert.equal(s.get().runsMin, 9);
assert.equal(s.get().avgBasis, 'filter_weekdays');

// broken or unavailable storage must not break the page
assert.equal(boot({ storage: storage({ 'cc-stats-v1': '{not json' }) }).get().preset, '3m');
const hostile = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('no'); } };
s = boot({ storage: hostile });
s.CC.state.set({ tab: 'sessions' });
s.CC.state.clear();
assert.equal(boot({ storage: null }).get().preset, '3m');

// subscribers hear about changes, and reset puts the filters back
s = boot();
let heard = 0;
const stop = s.CC.state.subscribe(() => heard++);
s.CC.state.set({ omitRules: ['x'], projects: ['y'] });
s.CC.state.reset();
stop();
s.CC.state.set({ tab: 'rhythm' });
assert.equal(heard, 2);
assert.deepEqual(plain([s.get().omitRules, s.get().projects, s.get().preset]), [[], null, '3m']);
assert.equal(s.CC.state.filter().from, '2026-09-25');
// a mangled link or an old blob must still open the page
assert.equal(boot({ hash: '#now?r' }).get().tab, 'now');
s = boot({ storage: storage({ 'cc-stats-v1': JSON.stringify({ sesCols: ['title', 'cost'], sesSort: { key: 'cost', dir: 1 },
  mergeRules: [null, { pattern: 'a', label: 'b' }], omitRules: [null, 'c'], projSort: null }) }) });
assert.deepEqual(plain(s.get().sesCols), ['title', 'cost_usd'], 'the old name of the cost column');
assert.deepEqual(plain(s.get().sesSort), { key: 'cost_usd', dir: 1 });
assert.deepEqual(plain([s.get().mergeRules, s.get().omitRules]), [[{ pattern: 'a', label: 'b' }], ['c']]);
assert.equal(s.get().projSort.key, 'active_sec');
// what each merge rule takes: first match wins, omitted projects are only counted
{
  const { groups } = load().filters;
  const folder = (path, sessions) => ({ path, sessions });
  const report = { history: { folders: [folder('/w/one', 4), folder('/w/one/api', 9), folder('/w/one-two', 1), folder('/tmp/x', 3)] } };
  const rule = (pattern, label) => ({ pattern, label });
  const got = plain(groups(report, [rule('/W/One/', 'api'), rule('/w/one', '/w/one'), rule('/tmp', 'tmp'), rule('/gone', 'x'), rule('', 'y')], ['/tmp']));
  assert.deepEqual(got.map(g => g.projects.map(p => p.path)), [['/w/one/api'], ['/w/one', '/w/one-two'], [], [], []]);
  assert.deepEqual(got.map(g => g.sessions), [9, 5, 0, 0, 0]);
  assert.deepEqual(got.map(g => g.hidden), [0, 0, 1, 0, 0]);
  // an anonymized report only has project names
  assert.deepEqual(plain(groups({ projects: [{ name: 'project-01', sessions: 7 }] }, [rule('project', 'all')], [])),
    [{ projects: [{ path: 'project-01', sessions: null }], hidden: 0, sessions: null }]);
}

console.log('state: ok');
