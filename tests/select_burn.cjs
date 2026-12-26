const { load, same, assert } = require('./select_harness.cjs');
const CC = load();
const data = { summary: { earliest: '2026-10-01', latest: '2026-10-02', tz_offset: '+08:00' } };
const B = CC.select.burn.make(data);
const at = iso => Date.parse(iso) / 1000;
const local = hm => at(`2026-10-01T${hm}:00+08:00`);
const row = (date, hours) => ({ date, by_hour_cost: Array.from({ length: 24 }, (_, i) => hours[i] || 0) });
const inc = (t, pct) => ({ t, pct, norm: pct, gapped: false });
const quota = (series, resets = []) => ({ series, resets, promos: [], notes: [] });

// two samples two hours apart: the dollars of every hour between them earned that percent
const q = quota({ week: [inc(local('01:10'), 40), inc(local('03:10'), 40)] });
same(B.quotaValue([row('2026-10-01', { 1: 40, 2: 40, 3: 40, 5: 500 })], q, 'week'), { usd: 150, pctSeen: 80 });
// a week that was not watched from its start is marked
const weeks = B.quotaWeeks([row('2026-10-01', { 1: 40 })], quota({ week: [inc(local('01:10'), 60)] }));
assert.equal(weeks[0].partial, true);
assert.equal(B.weekEta, undefined, 'the forecast comes from cc-stats now');
console.log('select_burn: ok');
