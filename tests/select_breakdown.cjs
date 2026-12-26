const { load, same, assert, day, data, span } = require('./select_harness.cjs');
const CC = load();
const B = CC.select.breakdown;

const d = data(
  [day('2026-10-05', 'a', 's1', { 9: 7200 }), day('2026-10-06', 'b', 's2', { 9: 3600 }, { by_skill_usage: {} }),
    day('2026-09-29', 'a', 's0', { 9: 3600 })],
  [{ date: '2026-10-05', project: 'a', intervals: [span(9, 11)] }, { date: '2026-10-06', project: 'b', intervals: [span(9, 10)] }]);
const F = CC.filters.make(d, { from: '2026-10-05', to: '2026-10-11' });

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
