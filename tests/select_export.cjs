const { load, same, assert, day, data, span } = require('./select_harness.cjs');
const CC = load();
const d = data([day('2026-10-05', 'a', 's1', { 9: 3600 }), day('2026-10-06', 'a', 's1', { 9: 3600 })],
  [{ date: '2026-10-05', project: 'a', intervals: [span(9, 10)] }],
  { daily: [{ date: '2026-10-05' }, { date: '2026-10-06' }] });
const out = CC.select.export.filtered(d, CC.filters.make(d, { from: '2026-10-05', to: '2026-10-06' }));
// the shape the old "Export filtered JSON" button produced
same(Object.keys(out).sort(), ['active', 'cost', 'daily', 'days', 'messages', 'sessions', 'sessions_list', 'tokens', 'union']);
same([out.active, out.days, out.sessions, out.messages, out.cost], [7200, 2, 1, 8, 2]);
same(Object.keys(out.daily[0]).sort(), ['active_sec', 'active_sec_union', 'date']);
assert.equal(out.sessions_list.length, 1, 'a session over two days is one row');
assert.equal(out.sessions_list[0].by_hour[9], 7200);
assert.equal(out.tokens.iterations, 2);
console.log('select_export: ok');
