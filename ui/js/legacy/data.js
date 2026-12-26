// Tests splice data in here; a generated report fills PAYLOAD instead and init() unpacks it.
let DATA = /*__CC_STATS_DATA__*/null;
const PAYLOAD = "/*__CC_STATS_PAYLOAD__*/";
const STORAGE_KEY = 'cc-stats-v1';

function countWeekdaysInRange(from, to) {
  if (!from || !to || from > to) return 0;
  let count = 0;
  const start = new Date(from + 'T00:00:00Z');
  const end = new Date(to + 'T00:00:00Z');
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay();
    if (dow >= 1 && dow <= 5) count++;
  }
  return count;
}

function clampDate(d) {
  if (!d || !DATA) return d;
  if (d < DATA.summary.earliest) return DATA.summary.earliest;
  if (d > DATA.summary.latest) return DATA.summary.latest;
  return d;
}

function saveState() {
  try {
    const blob = {
      from: state.from,
      to: state.to,
      projects: Array.from(state.projects),
      allSelected: state.allSelected,
      mergeRules: state.mergeRules,
      omitRules: state.omitRules,
      displayTz: state.displayTz,
      projSort: state.projSort,
      projCols: Array.from(state.projCols),
      projColWidths: state.projColWidths,
      quickPreset: state.quickPreset,
      avgBasis: state.avgBasis,
      sesSort: state.sesSort,
      sesCols: Array.from(state.sesCols),
      sesFilter: state.sesFilter,
      sesLimit: state.sesLimit,
      hourMetric: state.hourMetric,
      burnSize: state.burnSize,
      burnNorm: state.burnNorm,
      view: state.view, runsGroup: state.runsGroup, runsMin: state.runsMin, runsTop: state.runsTop,
      runsMinWeek: state.runsMinWeek, runsPlain: state.runsPlain, runsSort: state.runsSort, runsPinned: state.runsPinned,
      runsSubagents: state.runsSubagents, runsOutcome: state.runsOutcome,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(blob));
  } catch (e) { /* quota / private mode — silently ignore */ }
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const s = JSON.parse(raw);
    if (s.from) state.from = clampDate(s.from);
    if (s.to) state.to = clampDate(s.to);
    if (Array.isArray(s.mergeRules)) state.mergeRules = s.mergeRules;
    if (Array.isArray(s.omitRules)) state.omitRules = s.omitRules;
    if (typeof s.allSelected === 'boolean') state.allSelected = s.allSelected;
    if (s.displayTz) state.displayTz = s.displayTz;
    if (s.projSort) state.projSort = s.projSort;
    if (Array.isArray(s.projCols)) state.projCols = new Set(s.projCols);
    if (Array.isArray(s.projects)) state.projects = new Set(s.projects);
    if (s.projColWidths && typeof s.projColWidths === 'object') state.projColWidths = s.projColWidths;
    if (s.quickPreset !== undefined) state.quickPreset = s.quickPreset;
    if (s.avgBasis && AVG_BASIS[s.avgBasis]) state.avgBasis = s.avgBasis;
    if (s.sesSort && s.sesSort.key) state.sesSort = s.sesSort;
    if (Array.isArray(s.sesCols)) state.sesCols = new Set(s.sesCols);
    if (typeof s.sesFilter === 'string') state.sesFilter = s.sesFilter;
    if (typeof s.sesLimit === 'number') state.sesLimit = s.sesLimit;
    if (HOUR_METRICS[s.hourMetric]) state.hourMetric = s.hourMetric;
    if ([1, 3, 24].includes(s.burnSize)) state.burnSize = s.burnSize;
    if (typeof s.burnNorm === 'boolean') state.burnNorm = s.burnNorm;
    if (s.view === 'overview' || s.view === 'runs') state.view = s.view;
    if (s.runsGroup === 'trigger' || s.runsGroup === 'skill') state.runsGroup = s.runsGroup;
    for (const k of ['runsMin', 'runsTop', 'runsMinWeek']) if (Number.isFinite(s[k]) && s[k] > 0) state[k] = s[k];
    if (typeof s.runsPlain === 'boolean') state.runsPlain = s.runsPlain;
    if (typeof s.runsSubagents === 'boolean') state.runsSubagents = s.runsSubagents;
    if (['landed', 'prs', 'commits'].includes(s.runsOutcome)) state.runsOutcome = s.runsOutcome;
    if (s.runsSort && s.runsSort.key) state.runsSort = s.runsSort;
    if (typeof s.runsPinned === 'string' || s.runsPinned === null) state.runsPinned = s.runsPinned;
    return true;
  } catch (e) { return false; }
}

function clearStorage() {
  try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
  location.reload();
}

const AVG_BASIS = {
  active_days: {
    label:'Active days (default)',
    tip:'Numerator: project active. Denominator: days you actually worked this project (Days col). Answers: "intensity per day I opened it."',
    numer: p => p.active_sec,
    denom: p => p.days_active,
  },
  active_weekdays: {
    label:'Active weekdays only',
    tip:'Numerator: weekday-only active (Sat/Sun excluded). Denominator: WkDays you worked. Answers: "intensity on Mon-Fri I worked, ignoring weekend work."',
    numer: p => p.weekday_active_sec,
    denom: p => p.weekdays_active,
  },
  filter_weekdays: {
    label:'Filter weekdays (spread)',
    tip:'Numerator: total active. Denominator: ALL Mon-Fri in the filter window (regardless of whether you worked). Answers: "if I spread my work over every workday in this date range, how many hours per day."',
    numer: p => p.active_sec,
    denom: () => state._totalWeekdaysInRange || 0,
  },
  project_span_days: {
    label:'Project span days (first→last)',
    tip:'Numerator: total active. Denominator: days from project\'s first to last activity (inclusive). Answers: "treating the project as a daily routine while it was alive, how much per day."',
    numer: p => p.active_sec,
    denom: p => p.span_days,
  },
  project_span_weekdays: {
    label:'Project span weekdays (first→last)',
    tip:'Numerator: total active. Denominator: Mon-Fri count from first to last activity. Answers: "if I committed to working it every workday during its lifespan, how much per day."',
    numer: p => p.active_sec,
    denom: p => p.span_weekdays,
  },
  project_to_now_days: {
    label:'Project to now (days)',
    tip:'Numerator: total active. Denominator: days from first activity until report\'s latest data date. Answers: "as an ongoing daily commitment from start to now, how much per day."',
    numer: p => p.active_sec,
    denom: p => p.span_to_now_days,
  },
  project_to_now_weekdays: {
    label:'Project to now (weekdays)',
    tip:'Numerator: total active. Denominator: Mon-Fri count from first activity to report\'s latest data date. Answers: "as an ongoing weekday commitment from start to now, how much per workday."',
    numer: p => p.active_sec,
    denom: p => p.span_to_now_weekdays,
  },
};

const SES_COLS = [
  {key:'start',      label:'Start',    on:true,  num:false, sort:'start',
   render: s => fmtTime(s.start)},
  {key:'title',      label:'Title',    on:true,  num:false, sort:'title',
   render: s => s.title || s.session_id.slice(0,8)},
  {key:'project',    label:'Project',  on:true,  num:false, sort:'project',
   render: s => s.project},
  {key:'active_sec', label:'Active',   on:true,  num:true,  sort:'active_sec',
   render: s => fmtHMS(s.active_sec)},
  {key:'total_sec',  label:'Total',    on:false, num:true,  sort:'total_sec',
   render: s => fmtHMS(s.total_sec)},
  {key:'messages',   label:'Msgs',     on:true,  num:true,  sort:'messages',
   render: s => fmtInt(s.messages)},
  {key:'tokens',     label:'Tokens',   on:false, num:true,  sort:'tokens',
   render: s => fmtTok(totalTokens(s.tokens))},
  {key:'cost',       label:'Cost',     on:true,  num:true,  sort:'cost_usd',
   render: s => fmtUSD(s.cost_usd)},
  {key:'models',     label:'Models',   on:false, num:false, sort:null,
   render: s => {
     const span = document.createElement('span');
     for (const m of (s.models||[])) {
       const t = document.createElement('span');
       t.className = 'tag'; t.textContent = m; span.appendChild(t);
     }
     return span;
   }},
];

const PROJ_COLS = [
  {key:'name', label:'Project', on:true, num:false, sort:'name',
   hint:'Project path (cwd). Use Merge rules above to group multiple cwds under one label.',
   render: p => p.name},
  {key:'active_sec', label:'Active', on:true, num:true, sort:'active_sec',
   hint:'Sum of gap durations (≤ gap-threshold) across this project’s sessions. Overlapping parallel sessions in the same project are double-counted (see Parallelism).',
   render: p => fmtHMS(p.active_sec)},
  {key:'union_sec', label:'Union', on:false, num:true, sort:'union_sec',
   hint:'Wall-clock union of this project’s gaps (overlapping sessions within the project are deduped). Active − Union = self-overlap.',
   render: p => fmtHMS(p.union_sec)},
  {key:'parallelism', label:'Parallel', on:true, num:true, sort:'parallelism',
   hint:'Active ÷ Union. 1.00× = no overlap within this project. Higher = more parallel sessions in the same project (e.g., multiple tmux panes).',
   render: p => p.parallelism > 0 ? p.parallelism.toFixed(2)+'×' : '—'},
  {key:'total_sec', label:'Total', on:false, num:true, sort:'total_sec',
   hint:'Wall-clock total: sum of (last − first message) per session. Includes idle gaps.',
   render: p => fmtHMS(p.total_sec)},
  {key:'ratio', label:'A/T %', on:true, num:true, sort:'ratio',
   hint:'Active ÷ Total. How much of the open-session time was actually interactive (gaps ≤ gap-threshold). Low % means sessions were left open during long thinks/reads/breaks.',
   render: p => p.ratio.toFixed(1)+'%'},
  {key:'share', label:'% share', on:true, num:true, sort:'share',
   hint:'project.active_sec ÷ Σ(selected projects’ active_sec) × 100. Sum-based (not union), so with parallel sessions both numerator and denominator are inflated. Selected projects sum to 100%.',
   render: p => p.share.toFixed(1)+'%'},
  {key:'sessions', label:'Sess', on:true, num:true, sort:'sessions',
   hint:'Number of distinct Claude Code sessions (one .jsonl file each).',
   render: p => String(p.sessions)},
  {key:'sessions_per_day', label:'Sess/day', on:true, num:true, sort:'sessions_per_day',
   hint:'sessions ÷ Days. How many separate Claude Code sessions you opened per active day for this project. 1 = single long session; 5+ = many short sessions / context switches.',
   render: p => p.sessions_per_day.toFixed(1)},
  {key:'messages', label:'Msgs', on:true, num:true, sort:'messages',
   hint:'Total message events (user + assistant + tool results).',
   render: p => p.messages.toLocaleString()},
  {key:'days_active', label:'Days', on:false, num:true, sort:'days_active',
   hint:'Count of distinct dates (Mon–Sun, scan TZ) with any activity for this project. Compare with WkDays: Days − WkDays = weekend days worked. If Days == WkDays you never touched this project on Sat/Sun.',
   render: p => String(p.days_active)},
  {key:'avg_per_day', label:'Avg', on:true, num:true, sort:'avg_per_day',
   hint:'Average per day. Denominator depends on "Average basis" dropdown above the table. Hover the basis dropdown to see what each choice means.',
   render: p => (p.avg_per_day/3600).toFixed(2)+'h'},
  {key:'weekdays_active', label:'WkDays', on:false, num:true, sort:'weekdays_active',
   hint:'Count of Mon–Fri dates (Sat/Sun excluded) on which you actually had activity for this project, within the filter range.',
   render: p => String(p.weekdays_active)},
  {key:'tokens_total', label:'Tokens', on:false, num:true, sort:'tokens_total',
   hint:'input + output + cache_create (5m+1h) + cache_read.',
   render: p => fmtTok(p.tokens_total)},
  {key:'cost', label:'Cost', on:true, num:true, sort:'cost',
   hint:'Estimated USD if paid pay-as-you-go API. Max-plan subscribers don’t pay this; it’s an equivalent-cost reference.',
   render: p => fmtUSD(p.cost)},
  {key:'first', label:'First', on:false, num:false, sort:'first',
   hint:'Earliest timestamp seen for this project (in display TZ).',
   render: p => fmtTime(p.first)},
  {key:'last', label:'Last', on:false, num:false, sort:'last',
   hint:'Latest timestamp seen for this project (in display TZ).',
   render: p => fmtTime(p.last)},
  {key:'models', label:'Models', on:false, num:false, sort:null,
   hint:'Distinct Claude model IDs that handled this project’s sessions.',
   render: p => {
     const span = document.createElement('span');
     for (const m of p.models_arr) {
       const t = document.createElement('span');
       t.className = 'tag'; t.textContent = m; span.appendChild(t);
     }
     return span;
   }},
];

const state = {
  from: null, to: null,
  projects: new Set(),   // selected merged-project labels
  allSelected: true,     // sticky: when true, rebuild() auto-selects every project in range
  mergeRules: [],        // [{pattern, label}]
  omitRules: [],         // [pattern, ...] — substrings; projects matching are hidden everywhere
  displayTz: 'scan',     // 'scan' | 'local' | 'utc'
  projSort: {key: 'active_sec', dir: -1},
  projCols: new Set(PROJ_COLS.filter(c => c.on).map(c => c.key)),
  expandedProject: null,
  quickPreset: null,
  projColWidths: {},
  avgBasis: 'active_days',
  _totalWeekdaysInRange: 0,
  sesSort: {key: 'active_sec', dir: -1},
  sesCols: new Set(SES_COLS.filter(c => c.on).map(c => c.key)),
  sesFilter: '',
  sesLimit: 100,
  burnSize: 3,           // burn chart bucket, hours: 1 | 3 | 24
  burnNorm: false,       // quota percentages with the promo multiplier applied
  hourMetric: 'active',  // 'active' | 'output' | 'cost' — what the by-hour chart plots
  view: 'overview',      // 'overview' | 'runs'
  runsGroup: 'trigger',  // 'trigger' | 'skill'
  runsMin: 5,            // fewest runs for a table row / chart
  runsTop: 4,            // charts shown
  runsMinWeek: 3,        // fewest runs for a weekly point
  runsPlain: false,      // chart plain prompts too
  runsSort: {key: 'hours', dir: -1},
  runsPinned: null,      // trigger pinned first in the charts
  runsSubagents: true,   // parallelism chart counts subagents
  runsOutcome: 'landed', // 'landed' | 'prs' | 'commits' — what the What-landed charts count
};

function startResize(ev, th, key) {
  ev.preventDefault();
  ev.stopPropagation();
  const startX = ev.clientX;
  const startW = th.getBoundingClientRect().width;
  function onMove(e) {
    const w = Math.max(40, startW + (e.clientX - startX));
    th.style.width = w + 'px';
    state.projColWidths[key] = w;
  }
  function onUp() {
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
    saveState();
  }
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}
const charts = {};

