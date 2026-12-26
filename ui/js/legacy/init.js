// ---------- init ----------
async function init() {
  const fail = message => document.body.prepend(el('p', {style:'padding:40px'}, message));
  if (!DATA && PAYLOAD && !PAYLOAD.startsWith('/*')) {
    if (!CC.payload.supported()) return fail('This report needs a newer browser: DecompressionStream is missing.');
    try { DATA = CC.payload.decode(await CC.payload.inflate(PAYLOAD)); }
    catch (e) { console.error(e); return fail('The data in this report could not be read.'); }
  }
  if (!DATA) return fail('No data embedded.');

  const metaParts = [
    DATA.summary.earliest + ' → ' + DATA.summary.latest,
    'generated ' + DATA.summary.generated_at,
    'gap=' + DATA.summary.gap_threshold_min + 'm',
    'scan TZ=' + DATA.summary.tz_offset,
  ];
  document.getElementById('meta').textContent = metaParts.join(' · ');

  // default window: last N days from latest, where N comes from CLI default_window_days
  const window = DATA.summary.default_window_days || 90;
  const latest = DATA.summary.latest;
  const earliest = DATA.summary.earliest;
  let from = earliest;
  if (window > 0) {
    const ld = new Date(latest + 'T00:00:00Z');
    const fd = new Date(ld.getTime() - (window-1)*86400000);
    const fdStr = fd.toISOString().slice(0,10);
    from = fdStr > earliest ? fdStr : earliest;
  }
  state.from = from;
  state.to = latest;

  // overlay saved state (clamped) — must run AFTER defaults are set
  const loaded = loadState();

  document.getElementById('from').value = state.from;
  document.getElementById('to').value = state.to;
  document.getElementById('display-tz').value = state.displayTz;
  renderMergeList();

  // listeners
  document.getElementById('from').addEventListener('change', e => { state.from = e.target.value; state.quickPreset = null; renderQuickButtons(); rebuild(); });
  document.getElementById('to').addEventListener('change', e => { state.to = e.target.value; state.quickPreset = null; renderQuickButtons(); rebuild(); });
  document.getElementById('display-tz').addEventListener('change', e => { state.displayTz = e.target.value; render(); });
  document.getElementById('btn-all').addEventListener('click', () => selectAll(true));
  document.getElementById('btn-none').addEventListener('click', () => selectAll(false));
  document.getElementById('btn-reset').addEventListener('click', resetFilters);
  document.getElementById('btn-export').addEventListener('click', exportFiltered);
  document.getElementById('btn-add-merge').addEventListener('click', addMergeRule);
  document.getElementById('btn-add-omit').addEventListener('click', addOmitRule);
  document.getElementById('btn-clear-storage').addEventListener('click', clearStorage);
  document.getElementById('merge-label').addEventListener('keydown', e => { if (e.key === 'Enter') addMergeRule(); });
  document.getElementById('merge-pattern').addEventListener('keydown', e => { if (e.key === 'Enter') addMergeRule(); });
  document.getElementById('omit-pattern').addEventListener('keydown', e => { if (e.key === 'Enter') addOmitRule(); });
  renderOmitList();
  initRuns();

  renderColumnToggles();
  renderQuickButtons();
  renderAvgBasis();
  renderSessionLogToggles();
  const sesFilterInput = document.getElementById('ses-filter');
  const sesLimitSelect = document.getElementById('ses-limit');
  if (sesFilterInput) {
    sesFilterInput.value = state.sesFilter;
    sesFilterInput.addEventListener('input', e => { state.sesFilter = e.target.value; render(); });
  }
  for (const b of document.querySelectorAll('button[data-size], button[data-norm]')) {
    b.addEventListener('click', () => {
      if (b.dataset.size) state.burnSize = Number(b.dataset.size);
      else state.burnNorm = b.dataset.norm === '1';
      saveState(); renderBurn();
    });
  }
  initBurnGestures();
  const hourMetricSelect = document.getElementById('hour-metric');
  if (hourMetricSelect) {
    hourMetricSelect.value = state.hourMetric;
    hourMetricSelect.addEventListener('change', e => {
      if (HOUR_METRICS[e.target.value]) { state.hourMetric = e.target.value; saveState(); render(); }
    });
  }
  if (sesLimitSelect) {
    sesLimitSelect.value = String(state.sesLimit);
    sesLimitSelect.addEventListener('change', e => { state.sesLimit = parseInt(e.target.value, 10) || 100; render(); });
  }
  rebuild();
  performance.mark('CC_READY');
}

function renderAvgBasis() {
  const sel = document.getElementById('avg-basis');
  if (!sel) return;
  clear(sel);
  for (const [key, def] of Object.entries(AVG_BASIS)) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = def.label;
    if (key === state.avgBasis) opt.selected = true;
    sel.appendChild(opt);
  }
  sel.onchange = e => {
    state.avgBasis = e.target.value;
    updateAvgBasisTip();
    render();
  };
  updateAvgBasisTip();
}

function updateAvgBasisTip() {
  const tip = document.getElementById('avg-basis-tip');
  if (!tip) return;
  const def = AVG_BASIS[state.avgBasis];
  tip.textContent = def ? def.tip : '';
}

const QUICK_PRESETS = [
  {key:'this_week',  label:'This week'},
  {key:'last_week',  label:'Last week'},
  {key:'7d',         label:'Last 7 days'},
  {key:'this_month', label:'This month'},
  {key:'last_month', label:'Last month'},
  {key:'30d',        label:'Last 30 days'},
  {key:'3m',         label:'Last 3 months'},
  {key:'6m',         label:'Last 6 months'},
  {key:'1y',         label:'Last 1 year'},
  {key:'all',        label:'All time'},
];

function applyPreset(key) {
  const latest = DATA.summary.latest;
  const earliest = DATA.summary.earliest;
  const ref = new Date(latest + 'T12:00:00Z'); // anchor at latest data
  const toIso = d => d.toISOString().slice(0,10);
  let from = earliest, to = latest;

  switch (key) {
    case 'this_week': {
      const day = ref.getUTCDay();
      const dayFromMon = (day + 6) % 7;
      const mon = new Date(ref); mon.setUTCDate(ref.getUTCDate() - dayFromMon);
      from = toIso(mon); to = latest;
      break;
    }
    case 'last_week': {
      const day = ref.getUTCDay();
      const dayFromMon = (day + 6) % 7;
      const lastSun = new Date(ref); lastSun.setUTCDate(ref.getUTCDate() - dayFromMon - 1);
      const lastMon = new Date(lastSun); lastMon.setUTCDate(lastSun.getUTCDate() - 6);
      from = toIso(lastMon); to = toIso(lastSun);
      break;
    }
    case 'this_month': {
      const m = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), 1));
      from = toIso(m); to = latest;
      break;
    }
    case 'last_month': {
      const m = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth()-1, 1));
      const end = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth(), 0));
      from = toIso(m); to = toIso(end);
      break;
    }
    case '7d': case '30d': case '3m': case '6m': case '1y': {
      const days = {'7d':7, '30d':30, '3m':90, '6m':180, '1y':365}[key];
      const d = new Date(ref); d.setUTCDate(ref.getUTCDate() - (days-1));
      from = toIso(d); to = latest;
      break;
    }
    case 'all':
    default:
      from = earliest; to = latest;
  }
  if (from < earliest) from = earliest;
  if (to > latest) to = latest;
  state.from = from; state.to = to;
  state.quickPreset = key;
  document.getElementById('from').value = from;
  document.getElementById('to').value = to;
  renderQuickButtons();
  rebuild();
}

function renderQuickButtons() {
  const wrap = document.getElementById('quick-window-btns');
  if (!wrap) return;
  clear(wrap);
  for (const preset of QUICK_PRESETS) {
    const b = el('button', null, preset.label);
    b.style.width = 'auto';
    b.style.padding = '6px 10px';
    if (state.quickPreset === preset.key) {
      b.style.borderColor = 'var(--accent)';
      b.style.color = 'var(--accent)';
    }
    b.addEventListener('click', () => applyPreset(preset.key));
    wrap.appendChild(b);
  }
}

