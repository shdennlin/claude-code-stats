const { load, same, assert, day, data, span } = require('./select_harness.cjs');
const CC = load();
const T = CC.select.time;
const make = (d, state) => CC.filters.make(d, { from: '2026-10-05', to: '2026-10-11', ...state });

// two projects working the same two hours on Monday 10-05
const two = data(
  [day('2026-10-05', 'a', 's1', { 9: 3600, 10: 3600 }), day('2026-10-05', 'b', 's2', { 9: 3600, 10: 3600 })],
  [{ date: '2026-10-05', project: 'a', intervals: [span(9, 11)] }, { date: '2026-10-05', project: 'b', intervals: [span(9, 11)] }],
  { landed_daily: [{ date: '2026-10-05', project: 'a', prs: 2, other_merges: 1, commits: 5 }] });

let t = T.totals(two, make(two));
assert.equal(t.sumSec, 4 * 3600);
assert.equal(t.unionSec, 2 * 3600, 'overlapping projects count once in the union');
assert.equal(t.parallel, 2);
assert.equal(t.merges, 3);
assert.equal(t.replies, 4);
assert.equal(t.sessions, 2);
assert.equal(t.cost, 4);
t = T.totals(two, make(two, { projects: ['a'] }));
assert.equal(t.parallel, 1, 'one project is never less than one thread wide');
assert.equal(t.unionSec, 2 * 3600);

// merging the two projects must not count their shared hours twice
t = T.totals(two, make(two, { mergeRules: [{ pattern: 'a', label: 'x' }, { pattern: 'b', label: 'x' }] }));
assert.equal(t.unionSec, 2 * 3600);
assert.equal(T.totals(two, make(two, { omitRules: ['b'] })).sumSec, 2 * 3600);

// a day is never longer than 24h per calendar day
assert.ok(T.totals(two, make(two, { from: '2026-10-05', to: '2026-10-05' })).avgPerDaySec <= 86400);
assert.equal(T.totals(two, make(two, { from: '2026-10-05', to: '2026-10-06' })).avgPerDaySec, 3600);

// nothing selected: nulls, not NaN
t = T.totals(two, make(two, { projects: [] }));
assert.equal(t.parallel, null);
assert.equal(t.cacheHit, null);
assert.equal(t.cost, 0);

// series
let s = T.series(two, make(two, { from: '2026-10-05', to: '2026-10-06' }), { bucket: '1d', metric: 'cost' });
same(s.map(p => p.v), [4, 0]);
assert.equal(s[1].t - s[0].t, 86400);
assert.equal(new Date(s[0].t * 1000).toISOString(), '2026-10-05T00:00:00.000Z', 't is wall-clock time');
s = T.series(two, make(two, { from: '2026-10-05', to: '2026-10-05' }), { bucket: '1h', metric: 'parallel' });
assert.equal(s.length, 24);
assert.equal(s[9].v, 2);
assert.equal(s[0].v, null, 'no sample is not zero');
same(T.series(two, make(two), { bucket: '1d', metric: 'union' })[0].v, 7200);
same(T.series(two, make(two), { bucket: '1d', metric: 'merges' })[0].v, 3);
assert.equal(T.series(two, make(two), { bucket: '1w', metric: 'sum' }).length, 1);
const agents = data([], [], { agent_activity: [
  { date: '2026-10-05', project: 'a', kind: 'main', intervals: [span(9, 10)] },
  { date: '2026-10-05', project: 'a', kind: 'sub', intervals: [span(9, 10), span(9, 10)] }] });
assert.equal(T.series(agents, make(agents), { bucket: '1d', metric: 'agentMain' })[0].v, 3600);
assert.equal(T.series(agents, make(agents), { bucket: '1d', metric: 'agentSub' })[0].v, 7200);

// the previous period has the same length and ends the day before
let F = make(two);
same([F.previous().from, F.previous().to], ['2026-09-28', '2026-10-04']);
const cut = data([], [], {}); cut.summary.scan_from = '2026-10-01';
assert.equal(CC.filters.make(cut, { from: '2026-10-05', to: '2026-10-11' }).previous(), null, 'before the scan window');
assert.equal(T.delta(3, 2), 50);
assert.equal(T.delta(3, 0), null);
assert.equal(T.delta(3, null), null);

// today is unfinished: the previous period is compared up to the same time of day
const today = data(
  [day('2026-10-14', 'a', 's1', { 9: 3600, 15: 3600 }), day('2026-10-21', 'a', 's2', { 9: 3600 })],
  [{ date: '2026-10-14', project: 'a', intervals: [span(9, 10), span(15, 16)] }],
  { landed_daily: [{ date: '2026-10-14', project: 'a', prs: 1, other_merges: 0, commits: 1 }] });
today.summary.generated_at = '2026-10-21 12:00:00';
F = CC.filters.make(today, { from: '2026-10-21', to: '2026-10-21' });
const before = CC.filters.make(today, { from: '2026-10-15', to: '2026-10-21' }).previous();
let p = T.totals(today, before);
assert.equal(p.sumSec, 3600, 'the 15:00 hour of the matching day is after "now"');
assert.equal(p.cost, 1);
assert.equal(p.unionSec, 3600);
assert.equal(p.merges, null, 'counts without a time of day are not compared');
assert.equal(F.previous().from, '2026-10-20');

// a period that ends before the first data has nothing to compare with
assert.equal(make(two, { from: '2026-10-01', to: '2026-10-21' }).previous(), null);

// presets
same(CC.filters.presetRange('this_week', two), { from: '2026-10-19', to: '2026-10-21' });
same(CC.filters.presetRange('last_week', two), { from: '2026-10-12', to: '2026-10-18' });
same(CC.filters.presetRange('7d', two), { from: '2026-10-15', to: '2026-10-21' });
same(CC.filters.presetRange('all', two), { from: '2026-10-01', to: '2026-10-21' });
console.log('select_time: ok');
