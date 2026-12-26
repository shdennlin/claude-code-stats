const { load, same, assert, day, data, span } = require('./select_harness.cjs');
const CC = load();
const R = CC.select.rhythm;

// two Mondays in range: 2h on one, 4h on the other, both from 09:00
const d = data(
  [day('2026-10-05', 'a', 's1', { 9: 3600, 10: 3600 }), day('2026-10-12', 'a', 's2', { 9: 3600, 10: 3600, 11: 3600, 12: 3600 })],
  [{ date: '2026-10-05', project: 'a', intervals: [span(9, 11)] }, { date: '2026-10-12', project: 'a', intervals: [span(9, 13)] }]);
const F = CC.filters.make(d, { from: '2026-10-05', to: '2026-10-18' });
let g = R.grid(d, F, 'active');
assert.equal(g.occurrences[0], 2);
assert.equal(g.byWeekday[0], 3 * 3600, 'six hours over two Mondays average three');
assert.equal(g.cells[0][9], 3600);
assert.equal(g.cells[0][11], 1800);
assert.equal(g.byHour[9], 2 * 3600 / 14, 'per day of the range');
assert.equal(R.grid(d, F, 'cost').byWeekday[0], 3);
assert.ok(Math.abs(R.grid(d, F, 'output').byWeekday[0] - 30) < 1e-9);
const calendar = R.calendar(d, CC.filters.make(d, { from: '2026-10-12', to: '2026-10-12' }), 'active');
assert.equal(calendar.length, 21, 'every day of the data, whatever the date filter says');
same(calendar.filter(c => c.v).map(c => [c.date, c.v]), [['2026-10-05', 7200], ['2026-10-12', 14400]]);
console.log('select_rhythm: ok');
