// ---------- Runs ----------
// One run = a human prompt until the next one (built by cc-stats from the transcripts). Everything
// below recomputes from DATA.runs so it follows the date window, project selection, merge and omit rules.
const RUN_PLAIN = '(plain prompt)';
const RUN_COLORS = ['#7c9eff', '#a978ff', '#5dd39e', '#f5a35d', '#f06c6c', '#4fc3d9', '#d9c24f', '#c77dba'];
const RUN_OTHER = '#5a6275', C_WARN = '#f5a35d';

// Nearest-rank percentile on an ascending array: the same rule cc-stats uses for data.json.
function runPct(sorted, p) {
  return sorted.length ? sorted[Math.min(Math.floor(sorted.length * p), sorted.length - 1)] : 0;
}
function fmtRunDur(sec) {
  sec = Math.max(0, sec);
  if (sec < 60) return Math.round(sec) + 's';
  if (sec < 3600) return fmtNum(sec / 60, 1) + 'm';
  return fmtNum(sec / 3600, 1) + 'h';
}
function tzOffsetSec() {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec((DATA.summary && DATA.summary.tz_offset) || '');
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60) : 0;
}
function weekStart(date) {  // Monday of the week containing `date` (YYYY-MM-DD)
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
function weeksBetween(from, to) {
  const out = [];
  for (let w = weekStart(from); w <= to; ) {
    out.push(w);
    const d = new Date(w + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 7); w = d.toISOString().slice(0, 10);
  }
  return out;
}

let _runFirstSeen = null, _runLatest = '';
function runFirstSeen() {  // name -> first date it was ever seen, over ALL runs (not just the window)
  if (_runFirstSeen) return _runFirstSeen;
  _runFirstSeen = new Map(); _runLatest = '';
  for (const r of (DATA.runs || [])) {
    if (r.date > _runLatest) _runLatest = r.date;
    for (const n of [r.trigger, ...(r.skills || [])]) {
      const cur = _runFirstSeen.get(n);
      if (cur === undefined || r.date < cur) _runFirstSeen.set(n, r.date);
    }
  }
  return _runFirstSeen;
}

function runsFiltered() {
  const ok = new Map();
  const keep = (proj) => {
    let v = ok.get(proj);
    if (v === undefined) {
      v = !isOmitted(proj);
      if (v) { const m = applyMerge(proj); v = !isOmitted(m) && state.projects.has(m); }
      ok.set(proj, v);
    }
    return v;
  };
  return (DATA.runs || []).filter(r => r.date >= state.from && r.date <= state.to && keep(r.project));
}

// name -> runs. 'trigger': by what started the run. 'skill': by every skill used in it (a run can count in several).
function runGroups(runs, mode) {
  const g = new Map();
  for (const r of runs) {
    const names = mode === 'skill' ? Array.from(new Set([r.trigger, ...(r.skills || [])])).filter(n => n !== RUN_PLAIN) : [r.trigger];
    for (const n of names) { if (!g.has(n)) g.set(n, []); g.get(n).push(r); }
  }
  return g;
}

function summarizeRuns(name, rs) {
  const d = rs.map(r => r.dur_sec).sort((a, b) => a - b);
  const hours = d.reduce((a, b) => a + b, 0) / 3600;
  const interrupts = rs.reduce((a, r) => a + (r.interrupts || 0), 0);
  let last = rs[0].date;
  for (const r of rs) if (r.date > last) last = r.date;
  const over10 = d.filter(x => x > 600).length * 100 / d.length;
  const first = runFirstSeen().get(name) || rs[0].date;
  return {
    name, runs: d.length, median: runPct(d, .5), p90: runPct(d, .9), p99: runPct(d, .99), max: d[d.length - 1],
    hours, over10, interrupts, intPerHour: hours > 0 ? interrupts / hours : 0,
    endedByInterrupt: rs.filter(r => r.ended_by_interrupt).length * 100 / d.length,
    last, first, isNew: (Date.parse(_runLatest) - Date.parse(first)) / 86400000 <= 14,
    runner: d.length >= 5 && over10 >= 30,
  };
}

// Weekly median / P90 / hours for one group, over the weeks of the window. `ok` = enough runs to trust the point.
function runWeekly(rs, weeks, minWeek) {
  const by = new Map(weeks.map(w => [w, []]));
  for (const r of rs) { const b = by.get(weekStart(r.date)); if (b) b.push(r.dur_sec); }
  return weeks.map(w => {
    const d = by.get(w).sort((a, b) => a - b);
    return {week: w, n: d.length, median: runPct(d, .5), p90: runPct(d, .9), hours: d.reduce((a, b) => a + b, 0) / 3600, ok: d.length >= minWeek};
  });
}

function initRuns() {
  const has = !!(DATA.runs && DATA.runs.length);
  document.getElementById('tab-runs').hidden = !has;
  if (!has) state.view = 'overview';
  const g = id => document.getElementById(id);
  g('runs-group').value = state.runsGroup;
  g('runs-min').value = state.runsMin;
  g('runs-top').value = String(state.runsTop);
  g('runs-minweek').value = state.runsMinWeek;
  g('runs-plain').checked = state.runsPlain;
  g('runs-subagents').checked = state.runsSubagents;
  g('runs-outcome-metric').value = state.runsOutcome;
  g('runs-subagents').disabled = !hasSubagentParallelism();
  const apply = () => { saveState(); renderRuns(); };
  g('runs-group').addEventListener('change', e => { state.runsGroup = e.target.value; state.runsPinned = null; apply(); });
  g('runs-min').addEventListener('change', e => { state.runsMin = Math.max(1, Number(e.target.value) || 1); apply(); });
  g('runs-top').addEventListener('change', e => { state.runsTop = Number(e.target.value) || 4; apply(); });
  g('runs-minweek').addEventListener('change', e => { state.runsMinWeek = Math.max(1, Number(e.target.value) || 1); apply(); });
  g('runs-plain').addEventListener('change', e => { state.runsPlain = e.target.checked; apply(); });
  g('runs-subagents').addEventListener('change', e => { state.runsSubagents = e.target.checked; apply(); });
  g('runs-outcome-metric').addEventListener('change', e => { state.runsOutcome = e.target.value; apply(); });
  for (const b of document.querySelectorAll('#view-tabs button')) b.addEventListener('click', () => setView(b.dataset.view));
  setView(state.view, true);
}
function setView(v, initial) {
  state.view = v;
  document.getElementById('view-overview').hidden = v !== 'overview';
  document.getElementById('view-runs').hidden = v !== 'runs';
  for (const b of document.querySelectorAll('#view-tabs button')) b.classList.toggle('active', b.dataset.view === v);
  if (initial) return;  // init() renders everything once the filters are ready
  if (v === 'runs') renderRuns(); else render();
  saveState();
}

let _runTrendIds = [];
function renderRuns() {
  if (!DATA.runs || !DATA.runs.length) return;
  runFirstSeen();
  const runs = runsFiltered();
  const groups = runGroups(runs, state.runsGroup);
  const rows = Array.from(groups, ([name, rs]) => summarizeRuns(name, rs));
  const weeks = weeksBetween(state.from, state.to);
  document.getElementById('runs-note').textContent =
    fmtInt(runs.length) + ' runs in the window · ' + rows.filter(r => r.runs >= state.runsMin).length + ' of ' + rows.length +
    ' ' + (state.runsGroup === 'skill' ? 'skills' : 'triggers') + ' have at least ' + state.runsMin + ' runs.';
  renderRunsCards(runs);
  renderRunsTrend(groups, rows, weeks);
  renderRunsHours(runs, weeks);
  renderRunsParallel(weeks);
  renderRunsHeat();
  renderRunsOutcomes(weeks);
  renderRunsTable(rows.filter(r => r.runs >= state.runsMin), groups, weeks);
}

function runCard(label, val, sub) {
  return el('div', {class: 'card'}, el('div', {class: 'label'}, label), el('div', {class: 'val'}, val), el('div', {class: 'sub'}, sub || ''));
}
function renderRunsCards(runs) {
  const box = document.getElementById('runs-cards'); clear(box);
  if (!runs.length) { box.appendChild(runCard('Runs', '0', 'nothing in this window / selection')); return; }
  const d = runs.map(r => r.dur_sec).sort((a, b) => a - b);
  const total = d.reduce((a, b) => a + b, 0);
  const long = d.filter(x => x > 600);
  const longSec = long.reduce((a, b) => a + b, 0);
  const interrupts = runs.reduce((a, r) => a + (r.interrupts || 0), 0);
  box.append(
    runCard('Runs', fmtInt(runs.length), 'agent answered a prompt of yours'),
    runCard('Agent hours', fmtNum(total / 3600, 1), 'active time, gaps capped'),
    runCard('Median run', fmtRunDur(runPct(d, .5)), 'P90 ' + fmtRunDur(runPct(d, .9)) + ' · P99 ' + fmtRunDur(runPct(d, .99))),
    runCard('Runs over 10 min', fmtInt(long.length), fmtNum(total ? longSec * 100 / total : 0, 0) + '% of agent hours'),
    runCard('Interrupts / agent hour', fmtNum(total ? interrupts / (total / 3600) : 0, 2), fmtInt(interrupts) + ' markers · where you stepped in'),
  );
}

function dotDate(ms) { const d = new Date(ms); return String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); }
function minTick(v) { return [0.1, 1, 10, 100, 1000].includes(v) ? (v < 1 ? Math.round(v * 60) + 's' : v < 60 ? v + 'm' : (v / 60) + 'h') : ''; }

// Dots for every run (so a week with three runs looks like three runs) with the weekly median / P90 laid over them.
function trendConfig(rs, weeks) {
  const off = tzOffsetSec();
  const dot = r => ({x: (r.start + off) * 1000, y: Math.max(r.dur_sec / 60, 0.05), run: r});
  const weekly = runWeekly(rs, weeks, state.runsMinWeek).filter(w => w.ok);
  const mid = w => Date.parse(w.week + 'T00:00:00Z') + 3.5 * 86400000;
  const line = (label, key, color, dash) => ({type: 'line', label, data: weekly.map(w => ({x: mid(w), y: Math.max(w[key] / 60, 0.05)})),
    borderColor: color, backgroundColor: color, borderWidth: 2, borderDash: dash || [], pointRadius: 3, tension: 0.25, order: 0});
  return {
    type: 'scatter',
    data: {datasets: [
      {label: 'ended on its own', data: rs.filter(r => !r.ended_by_interrupt).map(dot), backgroundColor: 'rgba(124,158,255,.45)', pointRadius: 2.5, order: 2},
      {label: 'you interrupted', data: rs.filter(r => r.ended_by_interrupt).map(dot), backgroundColor: 'transparent', borderColor: C_WARN, borderWidth: 1.5, pointRadius: 3.5, order: 1},
      line('weekly median', 'median', '#5dd39e'),
      line('weekly P90', 'p90', '#a978ff', [5, 4]),
    ]},
    options: {
      maintainAspectRatio: false, animation: false,
      scales: {
        x: {type: 'linear', min: Date.parse(state.from + 'T00:00:00Z'), max: Date.parse(state.to + 'T00:00:00Z') + 86400000,
            ticks: {color: C_TEXT, maxTicksLimit: 6, callback: v => dotDate(v)}, grid: {color: C_GRID}},
        y: {type: 'logarithmic', min: 0.05, ticks: {color: C_TEXT, callback: minTick}, grid: {color: C_GRID}},
      },
      plugins: {
        legend: {display: false},
        tooltip: {callbacks: {label: ctx => ctx.raw.run
          ? ctx.raw.run.date + ' · ' + fmtRunDur(ctx.raw.run.dur_sec) + ' · ' + (ctx.raw.run.interrupts || 0) + ' interrupt(s)'
          : ctx.dataset.label + ' ' + fmtRunDur(ctx.raw.y * 60)}},
      },
    },
  };
}

function renderRunsTrend(groups, rows, weeks) {
  const host = document.getElementById('runs-trend'); clear(host);
  for (const id of _runTrendIds) if (charts[id]) { charts[id].destroy(); delete charts[id]; }
  _runTrendIds = [];
  let cands = rows.filter(r => r.runs >= state.runsMin && (state.runsPlain || r.name !== RUN_PLAIN));
  cands.sort((a, b) => b.hours - a.hours);
  const pinned = cands.find(r => r.name === state.runsPinned);
  if (pinned) cands = [pinned, ...cands.filter(r => r !== pinned)];
  cands = cands.slice(0, state.runsTop);
  if (!cands.length) { host.appendChild(el('div', {class: 'muted'}, 'No trigger has at least ' + state.runsMin + ' runs in this window.')); return; }
  cands.forEach((r, i) => {
    const id = 'ch-runs-trend-' + i; _runTrendIds.push(id);
    const title = el('h3', null, r.name);
    if (r.runner) title.appendChild(el('span', {class: 'badge runner'}, 'runner'));
    if (r.isNew) title.appendChild(el('span', {class: 'badge new'}, 'new'));
    const stats = el('div', {class: 'stats'}, r.runs + ' runs · median ' + fmtRunDur(r.median) + ' · P90 ' + fmtRunDur(r.p90) +
      ' · ' + fmtNum(r.hours, 1) + ' h · ' + fmtNum(r.endedByInterrupt, 0) + '% ended by your interrupt');
    const cell = el('div', {class: 'runs-cell'}, title, stats, el('div', {class: 'chart-wrap'}, el('canvas', {id})));
    host.appendChild(cell);
    makeChart(id, trendConfig(groups.get(r.name), weeks));
  });
}

// Stacked weekly agent hours by what started the run (always by trigger: the stack must not double count).
function renderRunsHours(runs, weeks) {
  const g = runGroups(runs, 'trigger');
  const rows = Array.from(g, ([name, rs]) => ({name, hours: rs.reduce((a, r) => a + r.dur_sec, 0) / 3600})).sort((a, b) => b.hours - a.hours);
  const top = rows.slice(0, 6).map(r => r.name), topSet = new Set(top);
  const series = new Map([...top, 'other'].map(n => [n, new Array(weeks.length).fill(0)]));
  const idx = new Map(weeks.map((w, i) => [w, i]));
  for (const r of runs) {
    const i = idx.get(weekStart(r.date));
    if (i !== undefined) series.get(topSet.has(r.trigger) ? r.trigger : 'other')[i] += r.dur_sec / 3600;
  }
  const names = [...top, 'other'].filter(n => series.get(n).some(v => v > 0));
  makeChart('ch-runs-hours', {
    type: 'line',
    data: {labels: weeks, datasets: names.map((n, i) => {
      const c = n === 'other' ? RUN_OTHER : RUN_COLORS[i % RUN_COLORS.length];
      return {label: n, data: series.get(n), fill: true, backgroundColor: c + 'aa', borderColor: c, borderWidth: 1, pointRadius: 0, tension: 0.25};
    })},
    options: {maintainAspectRatio: false, animation: false, interaction: {mode: 'index', intersect: false},
      scales: {x: {ticks: {color: C_TEXT, maxTicksLimit: 8}, grid: {color: C_GRID}},
               y: {stacked: true, beginAtZero: true, title: {display: true, text: 'agent hours / week', color: C_TEXT}, ticks: {color: C_TEXT}, grid: {color: C_GRID}}},
      plugins: {legend: {labels: {color: C_TEXT}}}},
  });
}

// How many agents ran at once. Computed by cc-stats from run intervals, so it ignores the project selection.
// With subagents counted, a main agent that is waiting on its own subagents is not counted on top of them:
// one subagent running alone is 1 thread of work, two at once are 2.
function hasSubagentParallelism() {
  const w = (DATA.runs_weekly_total || [])[0];
  return !!w && w.avg_parallel_all !== undefined;
}
function renderRunsParallel(weeks) {
  const by = new Map((DATA.runs_weekly_total || []).map(w => [w.week, w]));
  const at = w => by.get(w) || {};
  const withSub = state.runsSubagents && hasSubagentParallelism();
  document.getElementById('runs-par-note').textContent = withSub
    ? '— all projects, subagents counted; a main agent waiting on its subagents is not counted twice'
    : '— all projects, main sessions only';
  const pick = (w, sub, main) => { const v = at(w)[withSub ? sub : main]; return v === undefined ? null : v; };
  const datasets = [
    {label: withSub ? 'average, subagents counted' : 'average while any agent ran', data: weeks.map(w => pick(w, 'avg_parallel_all', 'avg_parallel')),
     borderColor: C_ACCENT, backgroundColor: C_ACCENT, pointRadius: 3, tension: 0.25, spanGaps: false},
    {label: withSub ? 'peak at once, subagents counted' : 'peak at once', data: weeks.map(w => pick(w, 'peak_parallel_all', 'peak_parallel')),
     borderColor: C_ACCENT2, backgroundColor: C_ACCENT2, borderDash: [5, 4], pointRadius: 3, stepped: true, spanGaps: false},
  ];
  if (withSub) datasets.push({label: 'for comparison: average, main sessions only', data: weeks.map(w => pick(w, 'avg_parallel', 'avg_parallel')),
     borderColor: C_TEXT, backgroundColor: C_TEXT, borderWidth: 1, pointRadius: 0, tension: 0.25, spanGaps: false});
  makeChart('ch-runs-par', {
    type: 'line',
    data: {labels: weeks, datasets},
    options: {maintainAspectRatio: false, animation: false,
      scales: {x: {ticks: {color: C_TEXT, maxTicksLimit: 8}, grid: {color: C_GRID}},
               y: {beginAtZero: true, title: {display: true, text: 'agents working', color: C_TEXT}, ticks: {color: C_TEXT, precision: 0}, grid: {color: C_GRID}}},
      plugins: {legend: {labels: {color: C_TEXT}}}},
  });
}

