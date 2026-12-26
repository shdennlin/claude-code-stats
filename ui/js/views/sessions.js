// "Find one session."
(() => {
  const CC = globalThis.CC;
  const { html, useMemo, useState, useEffect } = globalThis.htmPreact || {};
  const ui = CC.ui, fmt = CC.format;
  const COLUMNS = [
    { key: 'start', label: 'Start' }, { key: 'title', label: 'Title' }, { key: 'project', label: 'Project' },
    { key: 'active_sec', label: 'Active', num: true }, { key: 'total_sec', label: 'Total', num: true },
    { key: 'replies', label: 'Replies', num: true }, { key: 'messages', label: 'Events', num: true },
    { key: 'tokens', label: 'Tokens', num: true }, { key: 'cost_usd', label: 'Cost', num: true }, { key: 'models', label: 'Models' },
  ];
  const DEFAULT = ['start', 'title', 'project', 'active_sec', 'replies', 'cost_usd'];

  function Sessions({ data, F, state }) {
    const all = useMemo(() => CC.select.breakdown.sessions(data, F), [data, state]);
    const [page, setPage] = useState(0);
    const q = state.sesFilter.trim().toLowerCase();
    useEffect(() => setPage(0), [state.sesFilter, state.sesLimit, state.from, state.to]);
    const rows = q ? all.filter(s => [s.title, s.project, s.session_id].some(v => (v || '').toLowerCase().includes(q))) : all;
    const value = (s, key) => (key === 'tokens' ? CC.totalTokens(s.tokens) : key === 'title' ? s.title || s.session_id : s[key]);
    const sort = state.sesSort;
    const sorted = rows.slice().sort((a, b) => {
      const x = value(a, sort.key), y = value(b, sort.key);
      return (typeof x === 'string' ? x.localeCompare(y) : (x || 0) - (y || 0)) * sort.dir;
    });
    const size = [50, 100, 200].includes(state.sesLimit) ? state.sesLimit : 100;
    const pages = Math.max(1, Math.ceil(sorted.length / size));
    const at = Math.min(page, pages - 1);
    const chosen = state.sesCols || DEFAULT;
    const render = {
      start: s => html`<span class="nowrap">${ui.time(s.start, state.displayTz).slice(0, 16)}</span>`, title: s => s.title || s.session_id.slice(0, 8), project: s => s.project,
      active_sec: s => fmt.hms(s.active_sec), total_sec: s => fmt.hms(s.total_sec), replies: s => fmt.int(s.replies),
      messages: s => fmt.int(s.messages), tokens: s => fmt.tokens(CC.totalTokens(s.tokens)), cost_usd: s => fmt.usd(s.cost_usd),
      models: s => (s.models || []).map(m => html`<span class="tag">${m}</span>`),
    };
    const columns = COLUMNS.filter(c => chosen.includes(c.key)).map(c => ({ ...c, render: render[c.key], sortable: c.key !== 'models' }));
    const toggle = (key, on) => CC.state.set({ sesCols: COLUMNS.map(c => c.key).filter(k => (k === key ? on : chosen.includes(k))) });
    return html`
      <${ui.Card} title="Sessions">
        <div class="controls">
          <input type="search" class="grow" placeholder="Search title / project / session id…" value=${state.sesFilter}
            onInput=${e => CC.state.set({ sesFilter: e.currentTarget.value })} />
          <label class="muted small">Per page <select value=${size} onChange=${e => CC.state.set({ sesLimit: Number(e.currentTarget.value) })}>
            ${[50, 100, 200].map(n => html`<option value=${n}>${n}</option>`)}</select></label>
        </div>
        <div class="toggles">${COLUMNS.map(c => html`<${ui.Check} label=${c.label} checked=${chosen.includes(c.key)} onChange=${on => toggle(c.key, on)} />`)}</div>
        ${sorted.length ? html`<${ui.Table} columns=${columns} rows=${sorted.slice(at * size, (at + 1) * size)} limit=${0}
          sort=${sort} onSort=${s => CC.state.set({ sesSort: s })} keyOf=${s => s.file || s.project + '\u0000' + s.session_id} />`
          : html`<${ui.Empty} text=${q ? 'No sessions match “' + state.sesFilter + '”.' : undefined} />`}
        <div class="pager">
          <button type="button" disabled=${at === 0} onClick=${() => setPage(at - 1)}>‹ Previous</button>
          <span class="muted small">Page ${at + 1} of ${pages} · ${fmt.int(sorted.length)} matching of ${fmt.int(all.length)} sessions</span>
          <button type="button" disabled=${at >= pages - 1} onClick=${() => setPage(at + 1)}>Next ›</button>
        </div>
      <//>`;
  }

  CC.views = CC.views || {};
  CC.views.sessions = { label: 'Sessions', component: Sessions };
})();
