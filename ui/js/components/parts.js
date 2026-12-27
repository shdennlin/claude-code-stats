// Cards, tables and controls. Names from transcripts reach the page only as Preact text.
(() => {
  const CC = globalThis.CC;
  const { html, useState } = globalThis.htmPreact || {};
  const ui = CC.ui;

  ui.Help = ({ text }) => html`<span class="help" tabindex="0" title=${text} aria-label=${text}>?</span>`;

  ui.Card = ({ title, help, note, actions, children, class: cls }) => html`
    <section class=${'card ' + (cls || '')}>
      ${(title || actions) && html`<header class="card-head">
        <h2>${title} ${help && html`<${ui.Help} text=${help} />`}</h2>
        ${note && html`<span class="muted small">${note}</span>`}
        <div class="actions">${actions}</div>
      </header>`}
      ${children}
    </section>`;

  ui.Delta = ({ value }) => (value === null || value === undefined
    ? html`<span class="delta muted">—</span>`
    : html`<span class=${'delta ' + (value >= 0 ? 'up' : 'down')}>${value >= 0 ? '▲' : '▼'} ${CC.format.num(Math.abs(value), 0)}%</span>`);

  ui.Spark = ({ values, color = '#7c9eff' }) => {
    const v = (values || []).map(x => x || 0);
    if (v.length < 2) return html`<svg class="spark" width="90" height="22"></svg>`;
    const max = Math.max(1e-9, ...v);
    const points = v.map((y, i) => (i * 88 / (v.length - 1) + 1).toFixed(1) + ',' + (20 - y / max * 18).toFixed(1)).join(' ');
    return html`<svg class="spark" width="90" height="22"><polyline fill="none" stroke=${color} stroke-width="1.5" points=${points} /></svg>`;
  };

  ui.Kpi = ({ label, value, sub, delta, spark, color, help }) => html`
    <div class="kpi">
      <div class="kpi-label">${label} ${help && html`<${ui.Help} text=${help} />`}</div>
      <div class="kpi-value">${value}</div>
      <div class="kpi-foot">${delta !== undefined && html`<${ui.Delta} value=${delta} />`}<span class="muted">${sub}</span></div>
      ${spark && html`<${ui.Spark} values=${spark} color=${color} />`}
    </div>`;

  ui.Seg = ({ options, value, onChange, label }) => html`
    <div class="seg" role="group" aria-label=${label}>
      ${options.map(([key, text, disabled]) => html`
        <button type="button" class=${key === value ? 'on' : ''} disabled=${disabled} aria-pressed=${key === value}
          onClick=${() => onChange(key)}>${text}</button>`)}
    </div>`;

  ui.Check = ({ label, checked, onChange, disabled }) => html`
    <label class="check"><input type="checkbox" checked=${checked} disabled=${disabled}
      onChange=${e => onChange(e.currentTarget.checked)} /> ${label}</label>`;

  ui.Empty = ({ text = 'Nothing in this date range and project selection.' }) => html`<div class="empty">${text}</div>`;

  // columns: [{key, label, num, render(row), value(row), hint}]. Shows `limit` rows until asked for all.
  ui.Table = function Table({ columns, rows, sort, onSort, limit = 15, keyOf, expanded, onRow, detail, widths, onWidth }) {
    const [all, setAll] = useState(false);
    const column = sort && columns.find(c => c.key === sort.key);
    let sorted = rows;
    if (column) {
      const value = column.value || (r => r[column.key]);
      sorted = rows.slice().sort((a, b) => {
        const x = value(a), y = value(b);
        return (typeof x === 'string' ? x.localeCompare(y) : (x || 0) - (y || 0)) * sort.dir;
      });
    }
    const shown = all || !limit ? sorted : sorted.slice(0, limit);
    const resize = (event, key) => {
      event.preventDefault();
      event.stopPropagation();
      const th = event.currentTarget.parentElement;
      const start = event.clientX, width = th.getBoundingClientRect().width;
      const move = e => { th.style.width = Math.max(40, width + e.clientX - start) + 'px'; };
      const up = e => {
        document.removeEventListener('pointermove', move);
        document.removeEventListener('pointerup', up);
        onWidth(key, Math.max(40, width + e.clientX - start));
      };
      document.addEventListener('pointermove', move);
      document.addEventListener('pointerup', up);
    };
    return html`
      <div class="table-wrap"><table>
        <thead><tr>${columns.map(c => html`
          <th class=${c.num ? 'num' : ''} title=${c.hint} style=${widths && widths[c.key] ? { width: widths[c.key] + 'px' } : null}>
            <button type="button" class="th" disabled=${!onSort || c.sortable === false}
              onClick=${() => onSort({ key: c.key, dir: sort && sort.key === c.key ? -sort.dir : c.num ? -1 : 1 })}>
              ${c.label}${sort && sort.key === c.key ? (sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button>
            ${onWidth && html`<span class="resize" onPointerDown=${e => resize(e, c.key)}></span>`}
          </th>`)}</tr></thead>
        <tbody>${shown.map(row => {
          const key = keyOf ? keyOf(row) : undefined;
          return html`
            <tr key=${key} class=${onRow ? 'clickable' : ''} tabindex=${onRow ? 0 : undefined}
              onClick=${onRow && (() => onRow(row))} onKeyDown=${onRow && (e => e.key === 'Enter' && onRow(row))}>
              ${columns.map(c => html`<td class=${c.num ? 'num' : ''}>${c.render ? c.render(row) : row[c.key]}</td>`)}
            </tr>
            ${detail && expanded === key && html`<tr class="detail"><td colspan=${columns.length}>${detail(row)}</td></tr>`}`;
        })}</tbody>
      </table></div>
      ${limit && rows.length > limit ? html`<button type="button" class="link" onClick=${() => setAll(!all)}>
        ${all ? 'Show fewer' : 'Show all ' + rows.length}</button>` : null}`;
  };

  // A timestamp in the chosen display zone. `iso` carries the scan offset.
  ui.time = (iso, zone) => {
    if (!iso) return '';
    if (zone === 'scan') return iso.slice(0, 19).replace('T', ' ');
    const d = new Date(iso);
    if (zone === 'utc') return d.toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
    const two = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds());
  };
})();
