const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../templates/report.html'), 'utf8');
const script = html.match(/<script>\s*([\s\S]*?)<\/script>/)[1].replace(/\ninit\(\);\s*$/, '');
const data = {summary: {earliest:'2026-10-01', latest:'2026-10-02', tz_offset:'+08:00'},
  sessions: [], session_days: [], projects: [], daily: []};
const context = vm.createContext({console});
vm.runInContext(script.replace('/*__CC_STATS_DATA__*/null', JSON.stringify(data)) +
  '\nglobalThis.api={burnBuckets, burnChange, weekTotal, quotaValue, quotaWeeks, zoomView, panView, weekCurves, weekEta};', context);
const {burnBuckets, burnChange, weekTotal, quotaValue, quotaWeeks, zoomView, panView, weekCurves, weekEta} = context.api;
// results come from another realm: compare them as plain JSON
const same = (a, b, m = 'same JSON') => assert.deepEqual(JSON.parse(JSON.stringify(a)), b, m);

const at = iso => Date.parse(iso) / 1000;
const local = hm => at(`2026-10-01T${hm}:00+08:00`);
const row = (date, hours) => ({date, by_hour_cost: Array.from({length:24}, (_, i) => hours[i] || 0)});
const inc = (t, pct, norm = pct, gapped = false) => ({t, pct, norm, gapped});
const quota = (series, resets = []) => ({series, resets, promos: [], notes: []});

// ---- buckets ----
const rows = [row('2026-10-01', {1: 3, 4: 6, 5: 3})];
let q = quota({week: [inc(local('01:00'), 0), inc(local('04:00'), 2, 4), inc(local('07:00'), 9, 9, true)]});
let b = burnBuckets(rows, q, 3, '2026-10-01', '2026-10-01', false);
assert.equal(b.length, 8, 'one local day in 3h buckets');
same(b.slice(0, 3).map(x => x.start), [local('00:00'), local('03:00'), local('06:00')], 'aligned to local midnight');
same(b.slice(0, 2).map(x => [x.costTotal, x.cost]), [[3, 1], [9, 3]], 'dollars per hour and total');
same(b.slice(0, 3).map(x => x.week), [0, 2 / 3, null], 'zero is data, a gapped sample is not');
assert.equal(b[0].h5, null);
assert.equal(burnBuckets(rows, q, 3, '2026-10-01', '2026-10-01', true)[1].week, 4 / 3, 'normalized uses norm');
assert.equal(burnBuckets(rows, null, 3, '2026-10-01', '2026-10-01', false)[0].week, null, 'works without quota');

// the running bucket divides by the time elapsed, never by less than 15 minutes, and the future is not drawn
b = burnBuckets(rows, q, 3, '2026-10-01', '2026-10-01', false, local('04:30'));
assert.equal(b.length, 2);
assert.equal(b[1].cost, 4, "cost stamped after `now` is not counted");
b = burnBuckets([row('2026-10-01', {3: 1})], null, 3, '2026-10-01', '2026-10-01', false, local('03:01'));
assert.equal(b[1].cost, 4);

// ---- change ----
const two = [row('2026-10-01', {0: 10}), row('2026-10-02', {0: 15})];
q = quota({week: [inc(local('00:30'), 10), inc(local('00:30') + 86400, 15), inc(local('01:00') + 86400, 50, 50, true)]});
const now = at('2026-10-03T00:00:00+08:00');
let c = burnChange(two, q, 24, now, false);
same(c.cost, {now: 15, prev: 10, pct: 50});
same(c.week, {now: 15, prev: 10, pct: 50});
assert.equal(c.h5.pct, null, 'missing series');
c = burnChange([row('2026-10-02', {0: 15})], q, 24, now, false);
assert.equal(c.cost.pct, null, 'nothing to compare against');
// the hour in progress is all spent by now: it must not be prorated against a full hour
c = burnChange([row('2026-10-02', {0: 8})], null, 24, at('2026-10-02T00:30:00+08:00'), false);
assert.equal(c.cost.now, 8);

// ---- week total: everything since the last scheduled reset, including what later resets erased ----
q = quota({week: [inc(local('01:00'), 90), inc(local('02:00'), 4, 8), inc(local('05:00'), 80, 80, true), inc(local('06:00'), 30)]},
  [{t: local('02:00'), kind: 'scheduled'}, {t: local('04:00'), kind: 'extra'}]);
assert.equal(weekTotal(q, 'week', local('07:00'), false), 114);
assert.equal(weekTotal(q, 'week', local('07:00'), true), 118);
assert.equal(weekTotal(q, 'fable', local('07:00'), false), null);

// ---- estimated window size ----
q = quota({week: [inc(local('01:10'), 40), inc(local('02:10'), 40), inc(local('03:10'), 100, 100, true)]});
same(quotaValue([row('2026-10-01', {1: 46, 2: 50, 3: 500})], q, 'week'), {usd: 120, pctSeen: 80});
assert.equal(quotaValue(rows, quota({week: [inc(local('01:10'), 49)]}), 'week'), null, 'too little to extrapolate from');
assert.equal(quotaValue(rows, null, 'week'), null);

// the estimate only trusts percent whose dollars are in the report (--days / --from / --to / --project)
q = quota({week: [inc(at('2026-09-30T10:00:00+08:00'), 100), inc(local('01:10'), 80)]});
same(quotaValue([row('2026-10-01', {1: 40})], q, 'week'), {usd: 50, pctSeen: 80}, 'outside the report range is ignored');
q.costs_complete = false;
assert.equal(quotaValue([row('2026-10-01', {1: 40})], q, 'week'), null);
assert.equal(quotaWeeks([row('2026-10-01', {1: 40})], q)[0].usd, null);

// ---- one row per week between scheduled resets ----
q = quota({week: [inc(local('01:10'), 60), inc(local('02:10'), 30, 60), inc(local('03:10'), 30, 60)]},
  [{t: local('02:10'), kind: 'scheduled'}]);
same(quotaWeeks([row('2026-10-01', {1: 6, 2: 12, 3: 12})], q),
  [{from: local('01:10'), burned: 60, usd: 10}, {from: local('02:10'), burned: 120, usd: 20}]);
assert.equal(quotaWeeks(rows, quota({week: [inc(local('01:10'), 10)]}))[0].usd, null);
same(quotaWeeks(rows, null), []);

// ---- zoom and pan: a view is {from, to}; null means everything ----
const full = {from: 0, to: 1000};
same(zoomView(null, full, 500, 0.5, 10), {from: 250, to: 750}, 'zooms about the pointer');
same(zoomView(null, full, 0, 0.5, 10), {from: 0, to: 500}, 'the point under the pointer stays put');
same(zoomView({from: 100, to: 120}, full, 110, 0.1, 10), {from: 105, to: 115}, 'never narrower than the minimum');
assert.equal(zoomView({from: 100, to: 600}, full, 300, 10, 10), null, 'zoomed all the way out');
same(panView({from: 100, to: 200}, full, 50), {from: 150, to: 250});
same(panView({from: 100, to: 200}, full, -500), {from: 0, to: 100}, 'stops at the start');
same(panView({from: 100, to: 200}, full, 5000), {from: 900, to: 1000}, 'stops at the end');
assert.equal(panView(null, full, 50), null, 'nothing to pan when everything shows');

// ---- cumulative curve per weekly window, and when the meter reaches 100% ----
const W = 7 * 86400, r1 = local('00:00') + W, r2 = r1 + W;
const s2 = (t, pct, level, reset, extra = {}) => ({t, pct, norm: pct * 2, level, reset, gapped: false, ...extra});
q = quota({week: [
  s2(local('01:00'), 10, 10, r1), s2(local('03:00'), 20, 30, r1 + 60), s2(local('05:00'), 0, 0, r1),
  s2(local('00:00') + W + 3600, 6, 6, r2), s2(local('00:00') + W + 7200, 6, 12, r2, {gapped: true})]});
let w = weekCurves(q, local('00:00') + W + 3 * 3600, false);
assert.equal(w.length, 2, 'reset times within an hour are one window');
same(w[0].points.slice(0, 6), [{x:0,y:0}, {x:1,y:10}, {x:2,y:10}, {x:3,y:30}, {x:4,y:30}, {x:5,y:30}]);
assert.equal(w[0].points.length, 169, 'a finished week runs the full seven days');
same(w[1].points, [{x:0,y:0}, {x:1,y:6}, {x:2,y:12}, {x:3,y:12}], 'the running week stops now');
assert.equal(w[1].start, r1);
assert.equal(weekCurves(q, local('00:00') + W + 3600, true)[1].points[1].y, 12, 'normalized');
same(w[0].meter.slice(3, 6), [{x:3,y:30}, {x:4,y:30}, {x:5,y:0}], 'the dashboard reading follows resets');
same(weekCurves(null, 0, false), []);

// 48% burned in the last day = 2%/h; the meter is at 40%, so 30h to go
const now2 = local('00:00') + W + 86400;
q = quota({week: [s2(now2 - 3600, 48, 40, r2)]});
let e = weekEta(q, now2);
same([e.level, e.rate, e.eta, e.reset], [40, 2, now2 + 30 * 3600, r2]);
q = quota({week: [s2(now2 - 3600, 2.4, 40, r2)]});
e = weekEta(q, now2);
assert.equal(e.eta, null, 'resets before it gets there');
assert.equal(Math.round(e.atReset), 40 + Math.round(0.1 * (r2 - now2) / 3600));
assert.equal(weekEta(quota({week: [s2(now2 - 3600, 0, 40, r2)]}), now2).eta, null, 'idle');
assert.equal(weekEta(quota({week: [s2(now2 - 3600, 5, 100, r2)]}), now2).eta, now2, 'already there');
assert.equal(weekEta(q, r2 + 1), null, 'no reading for the running window yet');
assert.equal(weekEta(null, now2), null);

console.log('Burn view: buckets, rate of change, week totals and window estimate behave.');
