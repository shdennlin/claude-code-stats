// ---------- What landed ----------
// Counts come from git (cc-stats reads it): merged PRs and other merges into the integration branches, and
// commits. Per-hour figures divide by the agent hours of projects that have a git repo on the machine that
// ran cc-stats, so projects git cannot see do not dilute them. Like the parallelism chart this ignores the
// project selection: cc-stats counted per week, not per project.
const OUTCOME_MIN_HOURS = 10;  // a week or trailing window with fewer tracked agent hours gives no rate (a small denominator swings wildly)
const OUTCOME_ROLL = 4;        // trailing weeks in the smoothed rate
const OUTCOME_METRICS = {
  landed:  {label: 'merges',      count: w => w.landed || 0,      stack: [['merged_prs', 'merged PRs', '#5dd39e'], ['other_merges', 'other merges', '#7c9eff']]},
  prs:     {label: 'merged PRs',  count: w => w.merged_prs || 0,  stack: [['merged_prs', 'merged PRs', '#5dd39e']]},
  commits: {label: 'commits',     count: w => w.commits || 0,     stack: [['commits', 'commits', '#a978ff']]},
};
function hasOutcomes() { return !!(DATA.runs_git && DATA.runs_git.enabled); }
function outcomeSeries() {  // every week from the first to the last with data, so a trailing window never starts inside a gap
  const rows = new Map((DATA.runs_weekly_total || []).map(w => [w.week, w]));
  const keys = Array.from(rows.keys()).sort();
  if (!keys.length) return [];
  return weeksBetween(keys[0], keys[keys.length - 1]).map(w => rows.get(w) || {week: w, hours_tracked: 0});
}
function outcomeRates(series, metric) {  // weekly and trailing rate per tracked agent hour, aligned with `series`
  const m = OUTCOME_METRICS[metric] || OUTCOME_METRICS.landed;
  return series.map((w, i) => {
    const win = series.slice(Math.max(0, i - OUTCOME_ROLL + 1), i + 1);
    const hrs = win.reduce((a, x) => a + (x.hours_tracked || 0), 0);
    const n = win.reduce((a, x) => a + m.count(x), 0);
    const h = w.hours_tracked || 0;
    return {week: w.week, weekly: h >= OUTCOME_MIN_HOURS ? m.count(w) / h : null, rolling: hrs >= OUTCOME_MIN_HOURS ? n / hrs : null};
  });
}
function renderRunsOutcomes(weeks) {
  const panel = document.getElementById('runs-outcomes');
  const present = !!DATA.runs_git;
  panel.hidden = !present;
  if (!present) return;
  const body = document.getElementById('runs-outcome-body'), note = document.getElementById('runs-outcome-note');
  body.hidden = !hasOutcomes();
  if (!hasOutcomes()) { note.textContent = 'Git was not read (cc-stats ran with --no-git).'; return; }
  const g = DATA.runs_git, m = OUTCOME_METRICS[state.runsOutcome] || OUTCOME_METRICS.landed;
  const series = outcomeSeries(), by = new Map(series.map(w => [w.week, w]));
  const inWin = weeks.map(w => by.get(w) || {week: w, hours_tracked: 0});
  const hours = inWin.reduce((a, w) => a + (w.hours_tracked || 0), 0);
  const total = inWin.reduce((a, w) => a + m.count(w), 0);
  const sum = k => inWin.reduce((a, w) => a + (w[k] || 0), 0);
  const box = document.getElementById('runs-outcome-cards'); clear(box);
  box.append(
    runCard('Merges landed', fmtInt(sum('landed')), fmtInt(sum('merged_prs')) + ' PRs + ' + fmtInt(sum('other_merges')) + ' other merges'),
    runCard('Commits', fmtInt(sum('commits')), 'for comparison'),
    runCard('Tracked agent hours', fmtNum(hours, 1), 'in projects with a git repo here'),
    runCard('Per agent hour (' + m.label + ')', hours >= OUTCOME_MIN_HOURS ? fmtNum(total / hours, 2) : 'n/a', 'window total, ' + fmtInt(total) + ' ' + m.label),
    runCard('Coverage', fmtInt(g.projects_tracked) + ' / ' + fmtInt(g.projects_total), 'projects with a repo here, ' + fmtInt(g.repos) + ' repos'),
  );
  note.textContent = 'Counts are yours only' + ((g.authors || []).length ? ' (' + g.authors.join(', ') + ')' : '') + '. Merges are read from main, master, develop, dev, development and trunk; '
    + 'a merge of one of those into another is not counted. A repo whose path no longer exists on this machine is invisible, which is why per-hour figures use only the hours of projects git can see.';
  makeChart('ch-runs-out-count', {
    type: 'bar',
    data: {labels: weeks, datasets: m.stack.map(([key, label, color]) => ({label, data: inWin.map(w => w[key] || 0), backgroundColor: color + 'cc', borderColor: color, borderWidth: 1}))},
    options: {maintainAspectRatio: false, animation: false, interaction: {mode: 'index', intersect: false},
      scales: {x: {stacked: true, ticks: {color: C_TEXT, maxTicksLimit: 8}, grid: {color: C_GRID}},
               y: {stacked: true, beginAtZero: true, title: {display: true, text: m.label + ' per week', color: C_TEXT}, ticks: {color: C_TEXT, precision: 0}, grid: {color: C_GRID}}},
      plugins: {legend: {labels: {color: C_TEXT}}}},
  });
  // rates pool only the weeks on screen: a trailing window must not reach into weeks the chart does not show
  const rates = new Map(outcomeRates(inWin, state.runsOutcome).map(r => [r.week, r]));
  const at = w => rates.get(w) || {weekly: null, rolling: null};
  makeChart('ch-runs-out-rate', {
    type: 'line',
    data: {labels: weeks, datasets: [
      {label: 'week', data: weeks.map(w => at(w).weekly), showLine: false, borderColor: C_ACCENT, backgroundColor: 'rgba(124,158,255,.5)', pointRadius: 3, spanGaps: false},
      {label: OUTCOME_ROLL + '-week trailing', data: weeks.map(w => at(w).rolling), borderColor: C_GOOD, backgroundColor: C_GOOD, borderWidth: 2, pointRadius: 0, tension: 0.25, spanGaps: false},
    ]},
    options: {maintainAspectRatio: false, animation: false,
      scales: {x: {ticks: {color: C_TEXT, maxTicksLimit: 8}, grid: {color: C_GRID}},
               y: {beginAtZero: true, title: {display: true, text: m.label + ' per tracked agent hour', color: C_TEXT}, ticks: {color: C_TEXT}, grid: {color: C_GRID}}},
      plugins: {legend: {labels: {color: C_TEXT}}}},
  });
}

const RUN_COLS = [
  {key: 'name',       label: 'Trigger',       num: false},
  {key: 'runs',       label: 'Runs',          num: true,  fmt: fmtInt},
  {key: 'median',     label: 'Median',        num: true,  fmt: fmtRunDur},
  {key: 'p90',        label: 'P90',           num: true,  fmt: fmtRunDur},
  {key: 'p99',        label: 'P99',           num: true,  fmt: fmtRunDur},
  {key: 'max',        label: 'Max',           num: true,  fmt: fmtRunDur},
  {key: 'hours',      label: 'Hours',         num: true,  fmt: v => fmtNum(v, 1)},
  {key: 'over10',     label: '>10m',          num: true,  fmt: v => fmtNum(v, 0) + '%'},
  {key: 'intPerHour', label: 'Interrupts/h',  num: true,  fmt: v => fmtNum(v, 2)},
  {key: 'trend',      label: 'Weekly median', num: false, nosort: true},
  {key: 'last',       label: 'Last seen',     num: false},
];

function sparkline(series) {
  const W = 96, H = 22, ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('class', 'spark');
  const max = Math.max(...series.filter(p => p.ok).map(p => p.median), 1);
  const X = i => series.length > 1 ? 2 + i * (W - 4) / (series.length - 1) : W / 2;
  const Y = v => H - 3 - (v / max) * (H - 6);
  let seg = [];
  const flush = () => {
    if (seg.length > 1) {
      const pl = document.createElementNS(ns, 'polyline');
      pl.setAttribute('points', seg.map(p => p.join(',')).join(' '));
      pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', '#5dd39e'); pl.setAttribute('stroke-width', '1.5');
      svg.appendChild(pl);
    } else if (seg.length === 1) {
      const c = document.createElementNS(ns, 'circle');
      c.setAttribute('cx', seg[0][0]); c.setAttribute('cy', seg[0][1]); c.setAttribute('r', '1.8'); c.setAttribute('fill', '#5dd39e');
      svg.appendChild(c);
    }
    seg = [];
  };
  series.forEach((p, i) => { if (p.ok) seg.push([X(i).toFixed(1), Y(p.median).toFixed(1)]); else flush(); });
  flush();
  const t = document.createElementNS(ns, 'title');
  t.textContent = series.filter(p => p.ok).map(p => p.week + ': ' + fmtRunDur(p.median) + ' (' + p.n + ' runs)').join('\n') || 'not enough runs per week';
  svg.appendChild(t);
  return svg;
}

function renderRunsTable(rows, groups, weeks) {
  const head = document.getElementById('t-runs-head'); clear(head);
  for (const c of RUN_COLS) {
    const th = el('th', {class: c.num ? 'num' : ''}, c.label + (state.runsSort.key === c.key ? (state.runsSort.dir < 0 ? ' ▼' : ' ▲') : ''));
    if (!c.nosort) {
      th.dataset.sort = c.key;
      th.addEventListener('click', () => {
        state.runsSort = {key: c.key, dir: state.runsSort.key === c.key ? -state.runsSort.dir : (c.key === 'name' ? 1 : -1)};
        saveState(); renderRuns();
      });
    }
    head.appendChild(th);
  }
  const {key, dir} = state.runsSort;
  rows = rows.slice().sort((a, b) => (typeof a[key] === 'string' ? a[key].localeCompare(b[key]) : a[key] - b[key]) * dir);
  const tbody = document.querySelector('#t-runs tbody'); clear(tbody);
  for (const r of rows) {
    const tr = el('tr', {class: r.name === state.runsPinned ? 'pinned' : ''});
    tr.addEventListener('click', () => { state.runsPinned = state.runsPinned === r.name ? null : r.name; saveState(); renderRuns(); });
    for (const c of RUN_COLS) {
      const td = el('td', {class: c.num ? 'num' : ''});
      if (c.key === 'name') {
        td.appendChild(document.createTextNode(r.name));
        if (r.runner) td.appendChild(el('span', {class: 'badge runner'}, 'runner'));
        if (r.isNew) td.appendChild(el('span', {class: 'badge new'}, 'new'));
      } else if (c.key === 'trend') td.appendChild(sparkline(runWeekly(groups.get(r.name), weeks, state.runsMinWeek)));
      else td.textContent = c.fmt ? c.fmt(r[c.key]) : r[c.key];
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  if (!rows.length) tbody.appendChild(el('tr', null, el('td', {colspan: RUN_COLS.length, class: 'muted'}, 'No rows: lower "Min runs", or widen the date window.')));
}

function exportFiltered() {
  const f = computeFiltered();
  const blob = new Blob([JSON.stringify(f, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'cc-stats-filtered-' + state.from + '_' + state.to + '.json';
  a.click();
  URL.revokeObjectURL(url);
}

init();
