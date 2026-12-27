// The ⚙ drawer: display time zone, merge and omit rules, export and reset.
(() => {
  const CC = globalThis.CC;
  const { html, useState } = globalThis.htmPreact || {};
  const ui = CC.ui;

  function exportFiltered(data) {
    const F = CC.state.filter();
    const blob = new Blob([JSON.stringify(CC.select.export.filtered(data, F), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cc-stats-filtered-' + F.from + '_' + F.to + '.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  CC.views = CC.views || {};
  CC.views.Settings = function Settings({ data, state, onClose }) {
    const [pattern, setPattern] = useState('');
    const [label, setLabel] = useState('');
    const [omit, setOmit] = useState('');
    const addMerge = () => {
      if (!pattern.trim()) return;
      CC.state.set({ mergeRules: [...state.mergeRules, { pattern: pattern.trim(), label: label.trim() || pattern.trim() }], projects: null });
      setPattern(''); setLabel('');
    };
    const addOmit = () => {
      if (!omit.trim()) return;
      CC.state.set({ omitRules: [...state.omitRules, omit.trim()] });
      setOmit('');
    };
    const enter = f => e => e.key === 'Enter' && f();
    return html`
      <aside class="drawer" aria-label="Settings">
        <header class="card-head"><h2>Settings</h2><div class="actions"><button type="button" onClick=${onClose} aria-label="Close">×</button></div></header>
        <h3>Display time zone</h3>
        <select value=${state.displayTz} onChange=${e => CC.state.set({ displayTz: e.currentTarget.value })}>
          <option value="scan">Scan TZ (default)</option><option value="local">Browser local</option><option value="utc">UTC</option></select>
        <p class="muted small">Only timestamps change: days and hours are always bucketed in the scan TZ (${data.summary.tz_offset}).</p>
        <h3>Merge projects (substring → label)</h3>
        ${state.mergeRules.map((r, i) => html`<div class="row"><span class="name">${r.pattern} → ${r.label}</span>
          <button type="button" onClick=${() => CC.state.set({ mergeRules: state.mergeRules.filter((_, j) => j !== i), projects: null })}>Remove</button></div>`)}
        <div class="controls"><input placeholder="pattern" value=${pattern} onInput=${e => setPattern(e.currentTarget.value)} onKeyDown=${enter(addMerge)} />
          <input placeholder="label" value=${label} onInput=${e => setLabel(e.currentTarget.value)} onKeyDown=${enter(addMerge)} />
          <button type="button" onClick=${addMerge}>Add</button></div>
        <h3>Omit projects (hidden everywhere)</h3>
        ${state.omitRules.map((r, i) => html`<div class="row"><span class="name">${r}</span>
          <button type="button" onClick=${() => CC.state.set({ omitRules: state.omitRules.filter((_, j) => j !== i) })}>Remove</button></div>`)}
        <div class="controls"><input placeholder="pattern" value=${omit} onInput=${e => setOmit(e.currentTarget.value)} onKeyDown=${enter(addOmit)} />
          <button type="button" onClick=${addOmit}>Add</button></div>
        <h3>Data</h3>
        <div class="controls">
          <button type="button" onClick=${() => exportFiltered(data)}>Export filtered JSON</button>
          <button type="button" onClick=${() => CC.state.reset()}>Reset filters</button>
          <button type="button" onClick=${() => { CC.state.clear(); location.reload(); }}>Reset saved state</button>
        </div>
      </aside>`;
  };
})();
