// The shell: header, the one filter bar, the tabs. Only the open tab is mounted.
let DATA = null;
const PAYLOAD = "/*__CC_STATS_PAYLOAD__*/";
const STORAGE_KEY = 'cc-stats-v1';

(() => {
  const CC = globalThis.CC;
  const { html, render, useState, useEffect, useMemo } = globalThis.htmPreact;
  const ui = CC.ui, fmt = CC.format;
  const STALE_MS = 24 * 3600 * 1000;

  function ProjectPicker({ data, state }) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const rows = useMemo(() => {
      const all = CC.filters.make(data, { ...state, projects: null });
      return CC.select.breakdown.projectChoices(data, all);
    }, [data, state]);
    const names = rows.map(r => r.key);
    const on = name => state.projects === null || state.projects.includes(name);
    const toggle = (name, checked) => {
      const next = names.filter(n => (n === name ? checked : on(n)));
      CC.state.set({ projects: next.length === names.length ? null : next });
    };
    const chosen = state.projects === null ? 'all' : names.filter(on).length + ' of ' + names.length;
    useEffect(() => {
      const close = e => { if (e.key === 'Escape') setOpen(false); };
      document.addEventListener('keydown', close);
      return () => document.removeEventListener('keydown', close);
    }, []);
    return html`
      <div class="picker">
        <button type="button" onClick=${() => setOpen(!open)} aria-expanded=${open}>Projects: ${chosen} ▾</button>
        ${open && html`<div class="picker-panel">
          <input type="search" placeholder="Search projects…" value=${query} onInput=${e => setQuery(e.currentTarget.value)} />
          <div class="controls"><button type="button" onClick=${() => CC.state.set({ projects: null })}>Select all</button>
            <button type="button" onClick=${() => CC.state.set({ projects: [] })}>Clear</button></div>
          <p class="muted small">${CC.select.breakdown.SUM_NOTE}</p>
          <div class="picker-list">${rows.filter(r => r.key.toLowerCase().includes(query.toLowerCase())).map(r => html`
            <label class="row" key=${r.key}><input type="checkbox" checked=${on(r.key)} onChange=${e => toggle(r.key, e.currentTarget.checked)} />
              <span class="name">${r.key}</span><span class="muted">${fmt.hours(r.value)}</span></label>`)}
            ${!rows.length && html`<div class="muted">No projects in range.</div>`}</div>
        </div>`}
      </div>`;
  }

  function FilterBar({ data, state, onSettings }) {
    const { earliest, latest } = data.summary;
    const date = key => html`<input type="date" aria-label=${key} min=${earliest} max=${latest} value=${state[key]}
      onChange=${e => e.currentTarget.value && CC.state.set({ [key]: e.currentTarget.value })} />`;
    return html`
      <div class="filters">
        <select aria-label="Quick window" value=${state.preset || ''} onChange=${e => e.currentTarget.value && CC.state.set({ preset: e.currentTarget.value })}>
          <option value="">Custom</option>${CC.filters.PRESETS.map(([key, label]) => html`<option value=${key}>${label}</option>`)}</select>
        ${date('from')}<span class="muted">→</span>${date('to')}
        <${ui.Check} label="Compare with previous period" checked=${state.compare} onChange=${v => CC.state.set({ compare: v })} />
        <${ProjectPicker} data=${data} state=${state} />
        <button type="button" onClick=${onSettings} aria-label="Settings">⚙</button>
      </div>`;
  }

  function App({ data }) {
    const [state, setState] = useState(CC.state.get());
    const [settings, setSettings] = useState(false);
    useEffect(() => CC.state.subscribe(setState), []);
    useEffect(() => {
      const keys = e => {
        if (e.key === 'Escape') setSettings(false);
        const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName);
        const tab = CC.state.TABS[Number(e.key) - 1];
        if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && tab) CC.state.set({ tab });
      };
      const hash = () => CC.state.applyHash(location.hash);
      document.addEventListener('keydown', keys);
      window.addEventListener('hashchange', hash);
      return () => {
        document.removeEventListener('keydown', keys);
        window.removeEventListener('hashchange', hash);
      };
    }, []);
    const F = useMemo(() => CC.state.filter(), [state]);
    const View = CC.views[state.tab].component;
    const s = data.summary;
    const made = Date.parse(String(s.generated_at).replace(' ', 'T') + 'Z') - CC.offsetAt(s, Date.now() / 1000) * 1000;
    const stale = Date.now() - made > STALE_MS;
    return html`
      <header class="top">
        <div class="title"><h1>Claude Code Stats</h1>
          <span class="muted small">${s.earliest} → ${s.latest} · generated ${s.generated_at} · gap=${s.gap_threshold_min}m · scan TZ=${s.tz_offset}</span>
          ${stale && html`<span class="badge warn">data is more than 24 h old</span>`}</div>
        <${FilterBar} data=${data} state=${state} onSettings=${() => setSettings(!settings)} />
        <nav class="tabs">${CC.state.TABS.map((tab, i) => html`
          <button type="button" class=${tab === state.tab ? 'on' : ''} aria-current=${tab === state.tab ? 'page' : undefined}
            title=${'Key ' + (i + 1)} onClick=${() => CC.state.set({ tab })}>${CC.views[tab].label}</button>`)}</nav>
      </header>
      <main><${View} key=${state.tab} data=${data} F=${F} state=${state} /></main>
      ${settings && html`<${CC.views.Settings} data=${data} state=${state} onClose=${() => setSettings(false)} />`}`;
  }

  async function boot() {
    const root = document.getElementById('app');
    const fail = message => { root.textContent = message; };
    if (!DATA && PAYLOAD && !PAYLOAD.startsWith('/*')) {
      if (!CC.payload.supported()) return fail('This report needs a newer browser: DecompressionStream is missing.');
      try { DATA = CC.payload.decode(await CC.payload.inflate(PAYLOAD)); }
      catch (e) { console.error(e); return fail('The data in this report could not be read.'); }
    }
    if (!DATA) return fail('No data embedded.');
    if (!DATA.summary.earliest) return fail('No Claude Code activity was found in the scanned window.');
    let storage = null;
    try { storage = window.localStorage; } catch (e) { /* blocked: run without saving */ }
    CC.state.init(DATA, { storage, hash: location.hash, setHash: h => { try { history.replaceState(null, '', h); } catch (e) { /* file:// may refuse */ } } });
    root.textContent = '';
    render(html`<${App} data=${DATA} />`, root);
    requestAnimationFrame(() => requestAnimationFrame(() => performance.mark('CC_READY')));
  }

  boot();
})();
