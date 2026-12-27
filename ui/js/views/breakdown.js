// "Where do money and time go, and who grew?" One component for every dimension.
(() => {
  const CC = globalThis.CC;
  const { html, useMemo, useState } = globalThis.htmPreact || {};
  const ui = CC.ui, fmt = CC.format;
  const show = { cost: v => fmt.usd(v), time: v => fmt.hours(v), tokens: v => fmt.tokens(v), messages: v => fmt.int(v) };
  const C = () => CC.charts.COLORS;

  const PROJECT_COLUMNS = [
    ['name', 'Project', p => p.name, false, 'Project path (cwd). Merge rules in Settings group several under one label.'],
    ['active_sec', 'Active (sum)', p => fmt.hms(p.active_sec), true, 'Gaps up to the threshold, summed over sessions. Parallel sessions count twice.'],
    ['union_sec', 'Union', p => fmt.hms(p.union_sec), true, 'Wall-clock union of this project’s activity.'],
    ['parallelism', 'Parallel', p => (p.parallelism ? fmt.num(p.parallelism, 2) + '×' : '—'), true, 'Active ÷ Union.'],
    ['total_sec', 'Total', p => fmt.hms(p.total_sec), true, 'First to last message per session, idle time included.'],
    ['ratio', 'A/T %', p => fmt.num(p.ratio, 1) + '%', true, 'Active ÷ Total.'],
    ['share', '% share', p => fmt.num(p.share, 1) + '%', true, 'Share of the selected projects’ active time.'],
    ['sessions', 'Sess', p => fmt.int(p.sessions), true, 'Distinct sessions.'],
    ['sessions_per_day', 'Sess/day', p => fmt.num(p.sessions_per_day, 1), true, 'Sessions ÷ Days.'],
    ['replies', 'Replies', p => fmt.int(p.replies), true, 'Model responses.'],
    ['messages', 'Events', p => fmt.int(p.messages), true, 'Transcript lines: prompts, responses, tool results.'],
    ['days_active', 'Days', p => fmt.int(p.days_active), true, 'Days with activity.'],
    ['avg_per_day', 'Avg', p => fmt.num(p.avg_per_day / 3600, 2) + 'h', true, 'Average per day; the basis is chosen above the table.'],
    ['weekdays_active', 'WkDays', p => fmt.int(p.weekdays_active), true, 'Weekdays with activity.'],
    ['tokens_total', 'Tokens', p => fmt.tokens(p.tokens_total), true, 'All four kinds of token.'],
    ['cost', 'Cost', p => fmt.usd(p.cost), true, 'API-equivalent estimate.'],
    ['first', 'First', (p, zone) => ui.time(p.first, zone), false, 'First activity.'],
    ['last', 'Last', (p, zone) => ui.time(p.last, zone), false, 'Latest activity.'],
    ['models', 'Models', p => p.models_arr.map(m => html`<span class="tag">${m}</span>`), false, 'Models used.'],
  ];
  const DEFAULT_COLUMNS = ['name', 'active_sec', 'parallelism', 'ratio', 'share', 'sessions', 'sessions_per_day', 'replies', 'avg_per_day', 'cost'];

  const bars = (values, labels, color, format) => CC.charts.ranked.lines(labels, [{ name: '', values, color }], { format, type: 'bar' });
  const HOUR_LABELS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
  const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  function drill(p, data, F, state) {
    const counts = map => Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const list = CC.select.breakdown.sessions(data, F).filter(s => s.project === p.name).sort((a, b) => b.cost_usd - a.cost_usd).slice(0, 8);
    return html`<div class="drill">
      <div class="grid two">
        <div><h3>By hour of day (sum)</h3><${ui.Chart} option=${bars(p.by_hour.map(v => v / 3600), HOUR_LABELS, C().union, v => fmt.num(v, 1) + 'h')} height=${150} /></div>
        <div><h3>By weekday (sum)</h3><${ui.Chart} option=${bars(p.by_weekday.map(v => v / 3600), DAY_LABELS, C().parallel, v => fmt.num(v, 1) + 'h')} height=${150} /></div>
      </div>
      <div class="grid three">
        <div><h3>Top skills</h3>${counts(p.by_skill).map(([k, n]) => html`<div class="row"><span class="name">${k}</span><span>${fmt.int(n)}</span></div>`)}</div>
        <div><h3>Top tools</h3>${counts(p.by_tool).map(([k, n]) => html`<div class="row"><span class="name">${k}</span><span>${fmt.int(n)}</span></div>`)}</div>
        <div><h3>Sessions</h3>${list.map(s => html`<div class="row"><span class="name">${s.title || s.session_id.slice(0, 8)}</span><span>${fmt.usd(s.cost_usd)}</span></div>`)}</div>
      </div></div>`;
  }

  function FullTable({ data, F, state, dim, metric, rows }) {
    const [open, setOpen] = useState(false);
    const [expanded, setExpanded] = useState(null);
    const basisKey = CC.select.breakdown.AVG_BASIS[state.avgBasis] ? state.avgBasis : 'active_days';
    const projects = useMemo(() => (open && dim === 'project' ? CC.select.breakdown.projectTable(data, F, basisKey) : []), [open, data, state]);
    const chosen = state.projCols || DEFAULT_COLUMNS;
    const columns = dim === 'project'
      ? PROJECT_COLUMNS.filter(c => chosen.includes(c[0])).map(([key, label, render, num, hint]) => ({
        key, label, num, hint, render: p => render(p, state.displayTz), sortable: key !== 'models' }))
      : [{ key: 'key', label: 'Name' }, { key: 'value', label: CC.select.breakdown.METRIC_LABELS[metric], num: true, render: r => show[metric](r.value) },
        { key: 'share', label: '% share', num: true, render: r => fmt.num(r.share, 1) + '%' },
        { key: 'prev', label: 'Previous', num: true, render: r => (r.prev === null ? '—' : show[metric](r.prev)) }];
    const toggle = (key, on) => CC.state.set({ projCols: PROJECT_COLUMNS.map(c => c[0]).filter(k => (k === key ? on : chosen.includes(k))) });
    return html`
      <${ui.Card} title="Full table" actions=${html`<button type="button" onClick=${() => setOpen(!open)} aria-expanded=${open}>${open ? 'Hide' : 'Show'}</button>`}>
        ${open && dim === 'project' && html`
          <div class="toggles">
            <label class="muted small">Average basis
              <select value=${basisKey} onChange=${e => CC.state.set({ avgBasis: e.currentTarget.value })}>
                ${Object.entries(CC.select.breakdown.AVG_BASIS).map(([k, [label]]) => html`<option value=${k}>${label}</option>`)}
              </select></label>
            <span class="muted small">${CC.select.breakdown.AVG_BASIS[basisKey][1]}</span>
          </div>
          <div class="toggles">${PROJECT_COLUMNS.map(([key, label]) => html`<${ui.Check} label=${label} checked=${chosen.includes(key)} onChange=${on => toggle(key, on)} />`)}</div>
          <${ui.Table} columns=${columns} rows=${projects} sort=${state.projSort} onSort=${s => CC.state.set({ projSort: s })}
            keyOf=${p => p.name} onRow=${p => setExpanded(expanded === p.name ? null : p.name)} expanded=${expanded}
            detail=${p => drill(p, data, F, state)} widths=${state.projColWidths}
            onWidth=${(key, width) => CC.state.set({ projColWidths: { ...state.projColWidths, [key]: width } })} />`}
        ${open && dim !== 'project' && html`<${ui.Table} columns=${columns} rows=${rows} keyOf=${r => r.key} />`}
      <//>`;
  }

  function Breakdown({ data, F, state }) {
    const B = CC.select.breakdown;
    const METRIC_LABELS = B.METRIC_LABELS;
    const dim = B.DIMENSIONS.some(([k]) => k === state.dim) ? state.dim : 'project';
    const allowed = B.metricsFor(dim);
    const metric = allowed.includes(state.metric) ? state.metric : allowed[0];
    const rows = useMemo(() => B.rank(data, F, dim, metric), [data, state]);
    const [shown, setShown] = useState(15);
    const keys = state.picks.filter(k => rows.some(r => r.key === k)).slice(0, 4);
    const focus = keys.length ? keys : rows.slice(0, 1).map(r => r.key);
    const detail = useMemo(() => B.detail(data, F, dim, focus), [data, state, focus.join('\u0000')]);
    const pick = (key, on) => CC.state.set({ picks: on ? [...keys, key].slice(-4) : keys.filter(k => k !== key) });
    const color = i => C().series[i % 4];
    const value = d => d[metric === 'time' ? 'time' : metric];
    const max = rows.length ? rows[0].value : 1;
    const dates = focus.length ? detail.trends[focus[0]].map(d => d.date) : [];
    const trend = CC.charts.ranked.lines(dates, focus.map((k, i) => ({ name: k, color: color(i), values: detail.trends[k].map(value) })), { format: show[metric] });
    const hours = detail.byHour && focus.length
      ? CC.charts.ranked.lines(HOUR_LABELS, focus.map((k, i) => ({ name: k, color: color(i), values: detail.byHour[k].map(v => v / 3600) })), { format: v => fmt.num(v, 1) + 'h', type: 'bar' }) : null;
    const models = dim === 'project' && focus.length ? detail.byModel[focus[0]] : [];
    return html`
      <div class="controls">
        <${ui.Seg} label="Dimension" options=${B.DIMENSIONS} value=${dim} onChange=${v => { setShown(15); CC.state.set({ dim: v, picks: [] }); }} />
        <${ui.Seg} label="Measure" options=${['cost', 'time', 'tokens', 'messages'].map(m => [m, METRIC_LABELS[m], !allowed.includes(m)])} value=${metric}
          onChange=${v => CC.state.set({ metric: v })} />
      </div>
      ${!rows.length ? html`<${ui.Card}><${ui.Empty} /><//>` : html`
      <div class="grid breakdown">
        <${ui.Card} title="Ranking" note=${rows.length + ' total · tick up to 4 to compare'}>
          ${metric === 'time' && html`<p class="muted small">${B.SUM_NOTE}</p>`}
          ${rows.slice(0, shown).map(r => html`
            <div class=${'rank' + (focus.includes(r.key) ? ' on' : '')}>
              <input type="checkbox" aria-label="compare" checked=${keys.includes(r.key)} onChange=${e => pick(r.key, e.currentTarget.checked)} />
              <button type="button" class="rank-body" onClick=${() => CC.state.set({ picks: [r.key] })}>
                <span class="name">${r.key}</span>
                <span class="bar"><i style=${{ width: (r.value / max * 100) + '%', background: C()[metric === 'time' ? 'union' : metric] || C().union }}></i></span>
                <span class="num">${show[metric](r.value)}</span>
                <span class="num muted">${fmt.num(r.share, 0)}%</span>
                <${ui.Delta} value=${r.prev === null ? null : CC.select.time.delta(r.compared, r.prev)} />
                <${ui.Spark} values=${r.spark} />
              </button>
            </div>`)}
          ${rows.length > shown && html`<button type="button" class="link" onClick=${() => setShown(rows.length)}>Show all ${rows.length}</button>`}
        <//>
        <${ui.Card} title=${focus.length > 1 ? 'Compared' : focus[0]}>
          <h3>${METRIC_LABELS[metric]} by day</h3>
          <${ui.Chart} id="breakdown-trend" option=${trend} height=${220} />
          ${hours && html`<h3>${METRIC_LABELS.time} by hour of day</h3><${ui.Chart} option=${hours} height=${170} />`}
          ${models.length > 0 && html`<h3>Models</h3>${models.slice(0, 6).map(m => html`<div class="row"><span class="name">${m.model}</span><span>${fmt.usd(m.cost)}</span></div>`)}`}
          <h3>Sessions</h3>
          ${detail.sessions.slice(0, 8).map(s => html`<button type="button" class="mover" onClick=${() => CC.state.set({ tab: 'sessions', sesFilter: s.session_id })}>
            <span class="name">${s.title || s.session_id.slice(0, 8)}</span><span class="muted">${s.project}</span><span>${fmt.usd(s.cost)}</span></button>`)}
        <//>
      </div>
      <${FullTable} data=${data} F=${F} state=${state} dim=${dim} metric=${metric} rows=${rows} />`}`;
  }

  CC.views = CC.views || {};
  CC.views.breakdown = { label: 'Breakdown', component: Breakdown };
})();
