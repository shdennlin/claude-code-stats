// What the reader has chosen. Saved in localStorage (same key and names as the first viewer) and,
// for the tab and window, in the URL hash. A hash never names a project: URLs get shared.
(() => {
  const CC = globalThis.CC || (globalThis.CC = {});
  const KEY = 'cc-stats-v1';
  const TABS = ['now', 'timeline', 'rhythm', 'breakdown', 'runs', 'sessions'];
  const SAVED = ['mergeRules', 'omitRules', 'displayTz', 'projSort', 'projCols', 'projColWidths', 'avgBasis', 'sesSort', 'sesCols',
    'sesLimit', 'burnNorm', 'compare', 'dim', 'metric', 'bucket', 'hidden', 'rhythmMetric', 'runsGroup', 'runsMin', 'runsTop',
    'runsMinWeek', 'runsPlain', 'runsSort', 'runsPinned', 'runsSubagents', 'runsOutcome'];
  const defaults = () => ({
    tab: 'now', preset: null, from: null, to: null, compare: true, projects: null, mergeRules: [], omitRules: [], displayTz: 'scan',
    dim: 'project', metric: 'cost', picks: [], bucket: 'auto', hidden: [], rhythmMetric: 'active',
    projSort: { key: 'active_sec', dir: -1 }, projCols: null, projColWidths: {}, avgBasis: 'active_days',
    sesSort: { key: 'active_sec', dir: -1 }, sesCols: null, sesFilter: '', sesLimit: 100, burnNorm: false,
    runsGroup: 'trigger', runsMin: 5, runsTop: 4, runsMinWeek: 3, runsPlain: false, runsSort: { key: 'hours', dir: -1 },
    runsPinned: null, runsSubagents: true, runsOutcome: 'landed',
  });

  let data = null, env = null, state = defaults();
  const listeners = new Set();
  const known = preset => CC.filters.PRESETS.some(([key]) => key === preset);

  function defaultPreset() {
    const days = data.summary.default_window_days || 0;
    return { 7: '7d', 30: '30d', 90: '3m', 180: '6m', 365: '1y' }[days] || (days ? null : 'all');
  }

  // Fill from/to from the preset, or keep custom dates inside the data.
  function settle(s) {
    const { earliest, latest } = data.summary;
    if (s.preset) return Object.assign(s, CC.filters.presetRange(s.preset, data));
    const clamp = (d, fallback) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? (d < earliest ? earliest : d > latest ? latest : d) : fallback);
    s.from = clamp(s.from, earliest);
    s.to = clamp(s.to, latest);
    if (s.from > s.to) s.to = s.from;
    return s;
  }

  function window_(s) {
    const preset = defaultPreset();
    if (preset) return { ...s, preset };
    const from = CC.date.add(data.summary.latest, -((data.summary.default_window_days || 90) - 1));
    return { ...s, preset: null, from, to: data.summary.latest };
  }

  function load(s) {
    let saved = null;
    try { saved = JSON.parse(env.storage.getItem(KEY)); } catch (e) { return s; }
    if (!saved || typeof saved !== 'object') return s;
    const out = { ...s };
    for (const key of SAVED) {
      const v = saved[key], d = s[key];
      if (v === undefined) continue;
      // keep only values of the right kind: an old or hand-edited blob must not break the page
      if (d === null ? v === null || typeof v === 'string' || Array.isArray(v) : Array.isArray(d) ? Array.isArray(v) : typeof v === typeof d) out[key] = v;
    }
    // rules must be usable, and the cost column has been renamed
    out.mergeRules = out.mergeRules.filter(r => r && typeof r.pattern === 'string' && typeof r.label === 'string');
    out.omitRules = out.omitRules.filter(r => typeof r === 'string');
    const renamed = key => (key === 'cost' ? 'cost_usd' : key);
    if (out.sesCols) out.sesCols = out.sesCols.map(renamed);
    for (const key of ['sesSort', 'projSort', 'runsSort']) {
      if (!out[key] || typeof out[key].key !== 'string') out[key] = s[key];
    }
    out.sesSort = { ...out.sesSort, key: renamed(out.sesSort.key) };
    if (saved.allSelected === false && Array.isArray(saved.projects)) out.projects = saved.projects;
    if (known(saved.quickPreset)) out.preset = saved.quickPreset;
    else if (saved.from && saved.to) Object.assign(out, { preset: null, from: saved.from, to: saved.to });
    if (TABS.includes(saved.tab)) out.tab = saved.tab;
    else if (saved.view === 'runs') out.tab = 'runs';
    return out;
  }

  function fromHash(s, hash) {
    const [tab, query] = String(hash || '').replace(/^#/, '').split('?');
    const out = { ...s };
    if (TABS.includes(tab)) out.tab = tab;
    for (const pair of (query || '').split('&')) {
      const [k, v] = pair.split('=');
      if (k === 'p' && known(v)) out.preset = v;
      else if (k === 'r') { const [from, to] = String(v || '').split('..'); Object.assign(out, { preset: null, from, to }); }
      else if (k === 'dim' && /^[a-z]+$/.test(v)) out.dim = v;
      else if (k === 'metric' && /^[a-z]+$/.test(v)) out.metric = v;
    }
    return out;
  }

  function toHash(s) {
    const parts = [s.preset ? 'p=' + s.preset : 'r=' + s.from + '..' + s.to];
    if (s.tab === 'breakdown') parts.push('dim=' + s.dim, 'metric=' + s.metric);
    return '#' + s.tab + '?' + parts.join('&');
  }

  function persist() {
    const blob = { tab: state.tab, quickPreset: state.preset, from: state.from, to: state.to,
      allSelected: state.projects === null, projects: state.projects || [] };
    for (const key of SAVED) blob[key] = state[key];
    try { env.storage.setItem(KEY, JSON.stringify(blob)); } catch (e) { /* private mode or full: not fatal */ }
    env.setHash(toHash(state));
  }

  CC.state = {
    TABS,
    init(d, e) {
      data = d;
      env = e;
      state = settle(fromHash(load(window_(defaults())), e.hash));
      return state;
    },
    get: () => state,
    set(patch) {
      const next = { ...state, ...patch };
      if (('from' in patch || 'to' in patch) && !('preset' in patch)) next.preset = null;
      state = settle(next);
      persist();
      listeners.forEach(f => f(state));
    },
    subscribe(f) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    reset() {
      CC.state.set({ ...window_({}), projects: null, mergeRules: [], omitRules: [] });
    },
    clear() {
      try { env.storage.removeItem(KEY); } catch (e) { /* nothing to remove */ }
    },
    filter: () => CC.filters.make(data, state),
    applyHash(hash) {
      state = settle(fromHash(state, hash));
      listeners.forEach(f => f(state));
    },
    hashOf: toHash,
  };
})();
