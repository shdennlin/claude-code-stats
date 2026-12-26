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
// ---- a session that spans days: only the selected dates count (was tests/report_dates.cjs) ----
const spanning = (date, cost, extra = {}) => ({ ...day(date, 'P', 'session', { 9: 3600 }, { cost }), file: 'p/session.jsonl', ...extra });
const e = data([spanning('2026-10-01', 1), spanning('2026-10-02', 2)], []);
const view = (from, to, state) => CC.select.export.filtered(e, CC.filters.make(e, { from, to, ...state }));
let f = view('2026-10-02', '2026-10-02');
assert.equal(f.sessions, 1, 'a session that began yesterday is included');
assert.equal(f.cost, 2, 'only usage on the selected date is charged');
assert.equal(f.tokens.input, 200);
assert.equal(f.sessions_list[0].by_model['claude-opus-5'].cost_usd, 2);
assert.equal(f.sessions_list[0].by_tool.Read, 2);
assert.equal(CC.select.breakdown.projectTable(e, CC.filters.make(e, { from: '2026-10-02', to: '2026-10-02' }))[0].sessions, 1);
f = view('2026-10-01', '2026-10-02');
assert.equal(f.cost, 3);
assert.equal(f.sessions, 1, 'daily slices do not inflate session counts');
assert.equal(f.active, 7200);
assert.equal(f.sessions_list[0].by_model['claude-opus-5'].cost_usd, 3);
assert.equal(f.sessions_list[0].by_tool.Read, 4);
assert.equal(f.sessions_list[0].by_hour[9], 7200);
assert.equal(f.sessions_list[0].tokens.iterations, 2);
// an idle-only date must not erase models collected on an earlier date
e.session_days.push(spanning('2026-10-03', 0, { models: [], by_model: {}, messages: 0 }));
assert.equal(view('2026-10-01', '2026-10-03').sessions_list[0].models[0], 'claude-opus-5');
assert.equal(view('2026-10-01', '2026-10-03', { omitRules: ['P'] }).cost, 0, 'omit rules still apply to slices');
console.log('select_export: ok');
