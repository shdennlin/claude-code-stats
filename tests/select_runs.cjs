// Runs: the aggregation behind the "Runs & outcomes" tab.
// `node tests/select_runs.cjs [data.json]` -- with a data.json from cc-stats it also cross-checks every
// trigger against the numbers cc-stats computed itself.
const fs = require('node:fs');
const { load, same, assert } = require('./select_harness.cjs');
const CC = load();
const R = CC.select.runs;

// ---- fixture: runs spread over three weeks, two projects ----
const day = n => new Date(Date.UTC(2026, 9, 26 + n)).toISOString().slice(0, 10);   // 2026-10-26 is a Monday
const mk = (n, trigger, dur, o = {}) => ({date: day(n), start: Date.UTC(2026, 9, 26 + n, 9) / 1000, dur_sec: dur, trigger,
  interrupts: 0, ended_by_interrupt: false, project: 'proj-a', ...o});
const runs = [
  ...[0, 1, 2, 7, 8, 14].map((n, i) => mk(n, 'spectra-apply', [600, 1200, 1800, 900, 2400, 3000][i], {interrupts: i % 2, ended_by_interrupt: i % 3 === 0, skills: ['spectra-verify']})),
  ...[0, 1, 2, 3, 4, 7].map(n => mk(n, '(plain prompt)', 30 + n * 10)),
  mk(15, 'brand-new', 700), mk(16, 'brand-new', 800), mk(16, 'brand-new', 900), mk(17, 'brand-new', 950), mk(18, 'brand-new', 700),
  mk(1, 'other-project-skill', 5000, {project: 'proj-b'}),
];
const external = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2], 'utf8')) : null;
const data = external || {summary: {earliest: day(0), latest: day(18), tz_offset: '+00:00'}, runs, runs_weekly_total: [
  {week: day(0), avg_parallel: 1.2, peak_parallel: 3}, {week: day(7), avg_parallel: 1.5, peak_parallel: 2}]};

data.summary.scan_from = null;
data.summary.generated_at = data.summary.latest + ' 23:59:00';
const filter = (from, to, state) => CC.filters.make(data, { from, to, ...state });
const all = filter(data.summary.earliest, data.summary.latest);

if (external) {
  const groups = R.groups(R.filtered(data, all), 'trigger');
  const history = R.firstSeen(data);
  for (const t of external.by_trigger) {
    const s = R.summarize(t.name, groups.get(t.name), history);
    assert.equal(s.runs, t.runs, t.name + ' runs');
    assert.equal(s.median, t.median_sec, t.name + ' median');
    assert.equal(s.p90, t.p90_sec, t.name + ' p90');
    assert.equal(s.p99, t.p99_sec, t.name + ' p99');
    assert.equal(s.max, t.max_sec, t.name + ' max');
    assert.equal(s.interrupts, t.interrupts, t.name + ' interrupts');
    assert.ok(Math.abs(s.hours - t.hours) < 1e-9, t.name + ' hours');
    assert.equal(s.isNew, t.is_new, t.name + ' new flag');
    assert.equal(s.runner, t.runner, t.name + ' runner flag');
  }
  for (const w of external.runs_weekly) {
    const rs = groups.get(w.trigger).filter(r => CC.date.weekStart(r.date) === w.week);
    const got = R.weekly(rs, [w.week], 1)[0];
    assert.equal(got.n, w.runs, w.trigger + ' ' + w.week + ' n');
    assert.equal(got.median, w.median_sec, w.trigger + ' ' + w.week + ' median');
    assert.equal(got.p90, w.p90_sec, w.trigger + ' ' + w.week + ' p90');
  }
  console.log('Runs: viewer numbers match cc-stats for', external.by_trigger.length, 'triggers and', external.runs_weekly.length, 'weekly rows.');
  process.exit(0);
}

// ---- pure aggregation ----
assert.equal(R.pct([], .5), 0);
const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
same([.5, .9, .99].map(p => R.pct(ten, p)), [6, 10, 10], 'nearest-rank percentiles, same rule as cc-stats');
assert.equal(R.pct([1, 2, 3, 4, 5, 6, 7], .5), 4, 'index is floor(n * p): 3.5 -> 3, not rounded up');
assert.equal(CC.date.weekStart('2026-11-09'), '2026-11-09');
assert.equal(CC.date.weekStart('2026-11-15'), '2026-11-09');
assert.equal(CC.date.weekStart('2026-11-16'), '2026-11-16');
same(R.weeks('2026-11-11', '2026-11-24'), ['2026-11-09', '2026-11-16', '2026-11-23']);

assert.equal(R.filtered(data, filter(day(0), day(18))).length, runs.length, 'whole window keeps everything');
assert.ok(R.filtered(data, filter(day(7), day(18))).every(r => r.date >= day(7)), 'date window');
assert.ok(!R.filtered(data, filter(day(0), day(18), { projects: ['proj-a'] })).some(r => r.project === 'proj-b'), 'project selection');
assert.ok(!R.filtered(data, filter(day(0), day(18), { omitRules: ['proj-b'] })).some(r => r.project === 'proj-b'), 'omit rule');
const folded = filter(day(0), day(18), { projects: ['proj-a'], mergeRules: [{ pattern: 'proj-b', label: 'proj-a' }] });
assert.equal(R.filtered(data, folded).length, runs.length, 'merge rule folds proj-b into the selected proj-a');

const window = R.filtered(data, filter(day(0), day(18)));
const byTrig = R.groups(window, 'trigger'), bySkill = R.groups(window, 'skill');
const history = R.firstSeen(data);
assert.equal(byTrig.get('spectra-apply').length, 6);
assert.ok(bySkill.get('spectra-verify') && bySkill.get('spectra-verify').length === 6, 'a skill used inside runs gets its own group');
assert.ok(!bySkill.has('(plain prompt)'), 'plain prompts are not a skill');
const apply = R.summarize('spectra-apply', byTrig.get('spectra-apply'), history);
same([apply.runs, apply.median, apply.p90, apply.max], [6, 1800, 3000, 3000]);
assert.ok(Math.abs(apply.hours - (600 + 1200 + 1800 + 900 + 2400 + 3000) / 3600) < 1e-9);
assert.equal(apply.runner, true, '>= 5 runs and >= 30% over 10 minutes');
assert.equal(R.summarize('brand-new', byTrig.get('brand-new'), history).isNew, true, 'first seen in the last 14 days');
assert.equal(apply.isNew, false, 'older than 14 days');
const weekly = R.weekly(byTrig.get('spectra-apply'), R.weeks(day(0), day(18)), 3);
same(weekly.map(w => [w.n, w.ok]), [[3, true], [2, false], [1, false]], 'weeks with too few runs are not trusted');

// which groups are charted
const rows = [...byTrig].map(([name, rs]) => R.summarize(name, rs, history));
const pick = o => R.charted(rows, { min: 5, plain: false, pinned: null, top: 4, ...o }).map(r => r.name);
same(pick(), ['spectra-apply', 'brand-new'], 'min runs 5 leaves these two; plain prompts are left out');
assert.equal(pick({ pinned: 'brand-new' })[0], 'brand-new', 'pinned trigger is charted first');
assert.equal(pick({ plain: true, min: 6 }).length, 2, 'plain prompts are charted on request');
assert.equal(R.charted([], { min: 1, plain: true, top: 4 }).length, 0);
const stacked = R.stackedHours(window, R.weeks(day(0), day(18)));
assert.ok(Math.abs(stacked.reduce((a, s) => a + s.hours.reduce((x, y) => x + y, 0), 0) - window.reduce((a, r) => a + r.dur_sec, 0) / 3600) < 1e-9, 'the stack counts every run once');

// ---- parallelism: subagents counted or not ----
const weeks = R.weeks(day(0), day(18));
const withSubs = [
  {week: day(0), avg_parallel: 1.2, peak_parallel: 3, avg_parallel_all: 2.5, peak_parallel_all: 7, subagent_hours: 4, peak_subagents: 5},
  {week: day(7), avg_parallel: 1.5, peak_parallel: 2, avg_parallel_all: 1.5, peak_parallel_all: 2, subagent_hours: 0, peak_subagents: 0}];
const legacy = data.runs_weekly_total;
data.runs_weekly_total = withSubs;
let par = R.parallelism(data, weeks, true);
same(par.series.map(s => s.name), ['average, subagents counted', 'peak at once, subagents counted', 'for comparison: average, main sessions only']);
same(par.series.map(s => s.values[0]), [2.5, 7, 1.2], 'subagents counted, with the main-only average alongside');
par = R.parallelism(data, weeks, false);
same(par.series.map(s => s.values[0]), [1.2, 3], 'toggle off: main sessions only, no comparison line');
data.runs_weekly_total = legacy;
same(R.parallelism(data, weeks, true).series.map(s => s.values[0]), [1.2, 3], 'old data.json: no *_all fields, so main sessions');
assert.equal(R.hasSubagents(data), false, 'so the toggle is disabled');

// ---- what landed ----
const base = {hours_all: 1, avg_parallel: 1, peak_parallel: 1};
data.runs_weekly_total = [
  {...base, week: day(0),  hours_tracked: 40,  merged_prs: 3, other_merges: 5, landed: 8,  commits: 20},
  {...base, week: day(7),  hours_tracked: 5,   merged_prs: 1, other_merges: 1, landed: 2,  commits: 5},   // under 10 tracked hours: no rate
  {...base, week: day(14), hours_tracked: 50,  merged_prs: 6, other_merges: 4, landed: 10, commits: 30},
];
data.runs_git = {enabled: true, authors: ['me@x.io'], repos: 3, projects_total: 10, projects_tracked: 4};
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg + ': ' + a + ' vs ' + b);
let out = R.outcomes(data, weeks, 'landed');
same(out.stack.map(s => s.name), ['merged PRs', 'other merges'], 'merges are split into PRs and other merges');
same(out.stack.map(s => s.values), [[3, 1, 6], [5, 1, 4]]);
near(out.weekly[0], 8 / 40, 'week 1: 8 merges / 40 hours');
assert.equal(out.weekly[1], null, 'a week with under 10 tracked hours has no rate');
near(out.weekly[2], 10 / 50, 'week 3: 10 / 50');
near(out.trailing[1], 10 / 45, 'trailing rate pools the hours, not the weekly rates');
near(out.trailing[2], 20 / 95);
same([out.landed, out.commits, out.hours], [20, 55, 95]);
near(out.perHour, 20 / 95, 'merges per tracked agent hour over the window');
same([out.git.projects_tracked, out.git.projects_total], [4, 10], 'coverage');
out = R.outcomes(data, weeks, 'prs');
same(out.stack.map(s => s.values), [[3, 1, 6]], 'PRs only');
near(out.weekly[2], 6 / 50);
out = R.outcomes(data, weeks, 'commits');
same(out.stack.map(s => s.values), [[20, 5, 30]], 'commits are available but not the default');
near(out.perHour, 55 / 95);
out = R.outcomes(data, [day(14)], 'landed');
same(out.stack.map(s => s.values), [[6], [4]]);
near(out.trailing[0], 10 / 50, 'trailing rate uses only the weeks on screen');
data.runs_git = {enabled: false, authors: [], repos: 0, projects_total: 0, projects_tracked: 0};
same(R.outcomes(data, weeks, 'landed'), {enabled: false});
delete data.runs_git;
assert.equal(R.outcomes(data, weeks, 'landed'), null, 'older data.json: no section at all');

// ---- names come from transcripts: they stay plain strings ----
const EVIL = '</scr' + 'ipt><img src=x onerror=alert(1)>';
data.runs.push({...mk(3, EVIL, 400), skills: [EVIL + '2']});
const evil = R.filtered(data, filter(day(0), day(18)));
assert.ok(R.groups(evil, 'trigger').has(EVIL));
assert.ok(R.groups(evil, 'skill').has(EVIL + '2'));

// ---- when agents work together (runs_heat) ----
const heat = [];
for (let wd = 0; wd < 7; wd++) for (let h = 0; h < 24; h++) heat.push({weekday: wd, hour: h, hours: 0, avg_parallel: 0, peak_parallel: 0});
const heatAt = (wd, h) => heat[wd * 24 + h];
Object.assign(heatAt(0, 10), {hours: 10, avg_parallel: 2, peak_parallel: 3});   // the busiest cell
Object.assign(heatAt(0, 11), {hours: 1, avg_parallel: 5, peak_parallel: 5});    // under 2 h: blank, whatever its average
Object.assign(heatAt(0, 12), {hours: 5, avg_parallel: 1, peak_parallel: 1});    // half the top average
data.runs_heat = heat;
const h = R.heat(data);
assert.equal(h.cells.length, 168);
assert.equal(h.cells[10].strength, 1, 'the top cell is full strength');
assert.equal(h.cells[11].shown, false, 'a cell with under 2 hours is blank');
assert.equal(h.cells[12].strength, 0.5);
delete data.runs_heat;
assert.equal(R.heat(data), null, 'an older data.json has no heatmap');

console.log('select_runs: ok');
