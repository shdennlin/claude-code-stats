const { load, same, assert, day, data, span } = require('./select_harness.cjs');
const CC = load();
const B = CC.select.breakdown;

const d = data(
  [day('2026-10-05', 'a', 's1', { 9: 7200 }), day('2026-10-06', 'b', 's2', { 9: 3600 }, { by_skill_usage: {} }),
    day('2026-09-29', 'a', 's0', { 9: 3600 })],
  [{ date: '2026-10-05', project: 'a', intervals: [span(9, 11)] }, { date: '2026-10-06', project: 'b', intervals: [span(9, 10)] }]);
const F = CC.filters.make(d, { from: '2026-10-05', to: '2026-10-11', compare: true });

let rows = B.rank(d, F, 'project', 'cost');
same(rows.map(r => [r.key, r.value, r.prev]), [['a', 2, 1], ['b', 1, 0]]);
assert.ok(Math.abs(rows.reduce((s, r) => s + r.share, 0) - 100) < 1e-9, 'shares add up to 100%');
assert.ok(rows[0].spark.length > 1);
same(B.rank(d, F, 'project', 'time').map(r => r.value), [7200, 3600]);
same(B.rank(d, F, 'branch', 'cost').map(r => r.key), ['a · main', 'b · main']);
same(B.rank(d, F, 'skill', 'cost').map(r => [r.key, r.value]), [['sk', 1]]);
same(B.rank(d, F, 'tool', 'messages').map(r => [r.key, r.value]), [['Read', 4]]);
same(B.rank(d, F, 'tool', 'cost'), [], 'tools have no cost');
same(B.metricsFor('project'), ['cost', 'time', 'tokens', 'messages']);
same(B.metricsFor('model'), ['cost', 'tokens', 'messages']);
same(B.metricsFor('stop'), ['messages']);

const detail = B.detail(d, F, 'project', ['a', 'b']);
assert.equal(detail.trends.a.length, 7);
assert.equal(detail.trends.a[0].cost, 2);
assert.equal(detail.byHour.a[9], 7200);
same(detail.byModel.a.map(m => m.model), ['claude-opus-5']);
same(detail.sessions.map(s => s.session_id), ['s1', 's2']);
assert.equal(B.detail(d, F, 'tool', ['Read']).byHour, null);

// the projects table keeps the old columns and averages
const table = B.projectTable(d, F, 'active_days');
const a = table.find(r => r.name === 'a');
same([a.active_sec, a.union_sec, a.sessions, a.days_active, a.avg_per_day, a.parallelism], [7200, 7200, 1, 1, 7200, 1]);
assert.equal(B.projectTable(d, F, 'filter_weekdays').find(r => r.name === 'a').avg_per_day, 7200 / 5);
console.log('select_breakdown: ok');

// ---- the last day is unfinished ----
const today = data(
  [day('2026-10-19', 'a', 's1', { 9: 3600 }), day('2026-10-20', 'a', 's1', { 9: 3600 }),
    day('2026-10-21', 'a', 's2', { 9: 3600 }), day('2026-10-22', 'a', 's2', { 9: 3600 }),
    day('2026-10-20', 'a', 's3', { 15: 3600 })], []);
today.summary.latest = '2026-10-22';
const G = CC.filters.make(today, { from: '2026-10-21', to: '2026-10-22', compare: true });
// project cost has hourly figures: compared up to the same time of day
let r = B.rank(today, G, 'project', 'cost')[0];
same([r.value, r.compared, r.prev], [2, 2, 2], 'the 15:00 hour of 10-20 is after "now"');
// the others have none: both periods drop their unfinished day
for (const [dim, metric, value, compared, prev] of [['model', 'cost', 2, 1, 1], ['skill', 'cost', 1, 0.5, 0.5], ['project', 'messages', 4, 2, 2]]) {
  r = B.rank(today, G, dim, metric)[0];
  same([r.value, r.compared, r.prev], [value, compared, prev], dim + ' ' + metric);
}
r = B.rank(today, CC.filters.make(today, { from: '2026-10-22', to: '2026-10-22', compare: true }), 'model', 'cost')[0];
assert.equal(r.prev, null, 'no finished day to compare');
console.log('select_breakdown (unfinished day): ok');

// ---- M6: with comparison off nothing is compared ----
const off = CC.filters.make(d, { from: '2026-10-05', to: '2026-10-11', compare: false });
same(B.rank(d, off, 'project', 'cost').map(r => [r.prev, r.compared]), [[null, null], [null, null]]);
console.log('select_breakdown (compare off): ok');

// ---- M7: hours summed over sessions say so ----
assert.match(B.METRIC_LABELS.time, /\(sum\)/);
assert.match(B.SUM_NOTE, /parallel sessions/i);
console.log('select_breakdown (sum labels): ok');

// ---- M8: a project with cost but no active time can still be picked ----
const idle = data([day('2026-10-05', 'busy', 's1', { 9: 3600 }), day('2026-10-05', 'idle', 's2', {}, { cost_usd: 5 })], []);
const whole = CC.filters.make(idle, { from: '2026-10-05', to: '2026-10-11' });
same(B.projectChoices(idle, whole).map(c => [c.key, c.value]), [['busy', 3600], ['idle', 0]]);
console.log('select_breakdown (project choices): ok');
