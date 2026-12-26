// "When do I burn?"
(() => {
  const CC = globalThis.CC;
  const { html, useMemo } = globalThis.htmPreact || {};
  const ui = CC.ui, fmt = CC.format;
  const METRICS = {
    active: ['Active hours', v => fmt.num(v / 3600, 2) + 'h', 'union'],
    cost: ['Cost', v => fmt.usd(v), 'cost'],
    tokens: ['Tokens', v => fmt.tokens(v), 'tokens'],
    output: ['Output tokens', v => fmt.tokens(v), 'tokens'],
    agents: ['Agents at once', v => fmt.num(v, 2), 'agentMain'],
  };

  function Rhythm({ data, F, state }) {
    const metric = METRICS[state.rhythmMetric] ? state.rhythmMetric : 'active';
    const [label, format, colorKey] = METRICS[metric];
    const color = CC.charts.color(colorKey);
    const grid = useMemo(() => CC.select.rhythm.grid(data, F, metric), [data, state]);
    const week = useMemo(() => CC.charts.heatmap.week(grid, { format, color }), [grid]);
    const days = useMemo(() => CC.select.rhythm.calendar(data, F, metric), [data, state]);
    const calendar = useMemo(() => CC.charts.heatmap.calendar(days, { format: metric === 'agents' ? v => fmt.num(v, 1) + ' agent-hours' : format, color }), [days]);
    const empty = grid.byWeekday.every(v => !v);
    return html`
      <${ui.Card} title="By weekday and hour" help="Each value is the average over the times that weekday-and-hour came round in the date range."
        actions=${html`<${ui.Seg} label="Measure" options=${Object.entries(METRICS).map(([k, [text]]) => [k, text])} value=${metric}
          onChange=${v => CC.state.set({ rhythmMetric: v })} />`}>
        ${empty ? html`<${ui.Empty} />` : html`<${ui.Chart} id="rhythm-week" option=${week} height=${410} />`}
      <//>
      <${ui.Card} title=${label + ' every day'} help="All the data, whatever the date filter says. Click a day to filter every page to it.">
        <${ui.Chart} id="rhythm-calendar" option=${calendar} height=${150}
          onEvent=${{ click: e => CC.state.set({ from: e.value[0], to: e.value[0] }) }} />
      <//>`;
  }

  CC.views = CC.views || {};
  CC.views.rhythm = { label: 'Rhythm', component: Rhythm };
})();
