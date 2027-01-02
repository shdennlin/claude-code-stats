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
    const [move, setMove] = useState({ sources: [], dest: '', open: false, turn: 0 });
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
        <section><h3>Display time zone</h3>
          <select value=${state.displayTz} onChange=${e => CC.state.set({ displayTz: e.currentTarget.value })}>
            <option value="scan">Scan TZ (default)</option><option value="local">Browser local</option><option value="utc">UTC</option></select>
          <p class="muted small">Only timestamps change: days and hours are always bucketed in the scan TZ (${data.summary.tz_offset}).</p></section>
        <section><h3>Merge projects</h3>
          <p class="muted small">Every project whose path contains the text is shown under one label.</p>
          ${state.mergeRules.map((r, i) => {
            const can = CC.select.move.forRule(data, r);
            return html`<div class="rule"><div class="rule-text"><span>${r.pattern}</span>
                ${r.label !== r.pattern && html`<span><span class="muted">→</span> ${r.label}</span>`}
                ${can.why && html`<span class="muted small">${can.why}</span>`}</div>
              ${can.sources && html`<button type="button" title="Write the command that moves this history" onClick=${() => setMove({ ...can, open: true, turn: move.turn + 1 })}>Move…</button>`}
              <button type="button" aria-label=${'Remove rule ' + r.pattern} onClick=${() => CC.state.set({ mergeRules: state.mergeRules.filter((_, j) => j !== i), projects: null })}>Remove</button></div>`;
          })}
          <div class="add-rule"><input aria-label="Path contains" placeholder="Path contains" value=${pattern} onInput=${e => setPattern(e.currentTarget.value)} onKeyDown=${enter(addMerge)} />
            <input aria-label="Show as" placeholder="Show as" value=${label} onInput=${e => setLabel(e.currentTarget.value)} onKeyDown=${enter(addMerge)} />
            <button type="button" disabled=${!pattern.trim()} onClick=${addMerge}>Add</button></div></section>
        <section><h3>Omit projects</h3>
          <p class="muted small">Every project whose path contains the text is hidden everywhere.</p>
          ${state.omitRules.map((r, i) => html`<div class="rule"><div class="rule-text"><span>${r}</span></div>
            <button type="button" aria-label=${'Show again ' + r} onClick=${() => CC.state.set({ omitRules: state.omitRules.filter((_, j) => j !== i) })}>Remove</button></div>`)}
          <div class="add-rule"><input aria-label="Hide paths containing" placeholder="Path contains" value=${omit} onInput=${e => setOmit(e.currentTarget.value)} onKeyDown=${enter(addOmit)} />
            <button type="button" disabled=${!omit.trim()} onClick=${addOmit}>Add</button></div></section>
        <${ui.MoveHistory} data=${data} choice=${move} onChange=${setMove} />
        <section><h3>Data</h3>
          <div class="controls">
            <button type="button" onClick=${() => exportFiltered(data)}>Export filtered JSON</button>
            <button type="button" onClick=${() => CC.state.reset()}>Reset filters</button>
            <button type="button" onClick=${() => { CC.state.clear(); location.reload(); }}>Reset saved state</button>
          </div></section>
      </aside>`;
  };
})();
