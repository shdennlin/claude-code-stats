// "Will I hit the limit this week, and how does it compare?"
(() => {
  const CC = globalThis.CC;
  const { html, useMemo } = globalThis.htmPreact || {};
  const ui = CC.ui, fmt = CC.format;
  const DAY = 86400;

  const bucketFor = F => (F.days > 120 ? '1w' : '1d');
  const stampDay = (data, unix) => {
    const wall = CC.wall(data.summary, unix);
    return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][CC.date.weekday(new Date(wall * 1000).toISOString().slice(0, 10))]
      + ' ' + fmt.stamp(wall);
  };

  function kpis(data, F, state) {
    const T = CC.select.time;
    const cur = T.totals(data, F);
    const before = state.compare ? F.previous() : null;
    const prev = before ? T.totals(data, before) : null;
    const delta = key => (state.compare ? T.delta(cur[key], prev ? prev[key] : null) : undefined);
    const spark = metric => T.series(data, F, { bucket: bucketFor(F), metric }).map(p => p.v);
    const tokens = CC.totalTokens(cur.tokens);
    const prevTokens = prev ? CC.totalTokens(prev.tokens) : null;
    const C = CC.charts.COLORS;
    const cards = [
      { label: 'Cost', value: fmt.usd(cur.cost), delta: delta('cost'), sub: 'API-equivalent', spark: spark('cost'), color: C.cost,
        help: 'What this usage would cost pay-as-you-go. Subscribers do not pay it.' },
      { label: 'Active hours', value: fmt.hours(cur.unionSec), delta: delta('unionSec'), sub: 'wall clock', spark: spark('union'), color: C.union,
        help: 'Attention time: wall-clock union of gaps between messages in the selected projects.' },
      { label: 'Tokens', value: fmt.tokens(tokens), delta: state.compare ? T.delta(tokens, prevTokens) : undefined, sub: 'all four kinds',
        spark: spark('tokens'), color: C.tokens },
      { label: 'Parallelism', value: cur.parallel === null ? '—' : fmt.num(cur.parallel, 2) + '×', delta: delta('parallel'),
        sub: 'session time ÷ wall clock', spark: spark('parallel'), color: C.parallel },
      { label: 'Merged', value: cur.merges === null ? '—' : fmt.int(cur.merges), delta: delta('merges'),
        sub: cur.merges === null ? 'git not read' : 'PRs and merges', spark: cur.merges === null ? null : spark('merges'), color: C.merges },
    ];
    return { cur, prev, cards };
  }

  // Spending since Monday against earlier weeks: what stands in when there is no quota data.
  function spendCurves(data, F) {
    const D = CC.date;
    const latest = data.summary.latest;
    const all = CC.filters.make(data, { from: data.summary.earliest, to: latest, projects: F.projects, mergeRules: F.mergeRules, omitRules: F.omitRules });
    const byHour = new Map();
    for (const r of CC.select.time.rows(data, all)) {
      const week = D.weekStart(r.date);
      if (!byHour.has(week)) byHour.set(week, new Array(168).fill(0));
      (r.by_hour_cost || []).forEach((v, h) => { byHour.get(week)[D.weekday(r.date) * 24 + h] += v; });
    }
    const now = CC.filters.now(data);
    return [...byHour].sort().slice(-6).map(([week, hours]) => {
      const running = week === D.weekStart(latest);
      const until = running && now ? Math.min(168, D.weekday(now.date) * 24 + Math.ceil(now.minute / 60)) : 168;
      let sum = 0;
      const points = [{ x: 0, y: 0 }];
      for (let h = 0; h < until; h++) points.push({ x: h + 1, y: (sum += hours[h]) });
      return { start: D.day(week) * DAY, points };
    });
  }

  function quotaPanel(data, F, state, B, now) {
    const quota = data.quota;
    const has = !!(quota && quota.series.week);
    const curves = has ? B.weekCurves(quota, now, state.burnNorm) : spendCurves(data, F);
    const forecast = has && !state.burnNorm ? quota.forecast : null;
    const option = curves.length ? CC.charts.ranked.week(curves, { forecast, format: has ? v => fmt.num(v, 0) + '%' : fmt.usd }) : null;
    if (option && !has) option.series = option.series.filter(s => s.name !== 'steady pace to 100%');
    const reading = window => (has ? B.reading(quota, window, now) : null);
    const gauge = (label, window) => {
      const r = reading(window);
      return html`<div class="gauge"><span>${label}</span>
        <b>${r ? fmt.num(r.level, 0) + '%' : '—'}</b>
        <span class="bar"><i style=${{ width: Math.min(100, r ? r.level : 0) + '%', background: CC.charts.color(window === '5h' ? 'h5' : window) }}></i></span>
        <span class="muted small">${r ? 'resets ' + stampDay(data, r.reset) : 'no reading'}</span></div>`;
    };
    const f = has ? quota.forecast : null;
    return html`
      <div class="grid now-main">
        <${ui.Card} title=${has ? 'Week limit, hour by hour' : 'Spending this week against earlier weeks'}
          help=${has ? 'Everything burned since each weekly window opened, including what an extra reset wiped. The quota is account-wide.' : 'Cumulative API-equivalent dollars since Monday.'}
          actions=${has && html`<${ui.Seg} label="Quota units" options=${[[false, 'Actual'], [true, 'Normal quota']]} value=${state.burnNorm}
            onChange=${v => CC.state.set({ burnNorm: v })} />`}>
          ${option ? html`<${ui.Chart} id="week-curve" option=${option} height=${320} />` : html`<${ui.Empty} />`}
        <//>
        <${ui.Card} title="Right now" note=${has ? 'account-wide' : ''}>
          ${has ? html`
            ${gauge('Week', 'week')}${gauge('5 hours', '5h')}${gauge('Fable week', 'fable')}
            <div class="forecast">${f ? html`
              <div class="muted small">${f.eta ? (f.level >= 100 ? 'Limit reached' : 'Expected to reach 100%') : 'Expected at reset'}</div>
              <b>${f.eta ? (f.level >= 100 ? 'now' : stampDay(data, f.eta)) : fmt.num(f.at_reset, 0) + '%'}</b>
              <div class="muted small">${'at reset ' + fmt.num(f.low, 0) + '–' + fmt.num(f.high, 0) + '% · ' +
                (f.method === 'weeks' ? 'from what past weeks added after this point' : 'at the last 24 hours’ pace')}</div>`
              : html`<div class="muted small">No reading for the running week yet.</div>`}</div>`
            : html`<p class="muted">No quota data in this report (--no-quota, --anonymize or no source). Dollars only.</p>`}
        <//>
      </div>`;
  }

  function burnDetails(data, F, state, B, now) {
    const quota = CC.select.burn.sampled(data) ? data.quota : null;
    const rows = CC.select.time.rows(data, CC.filters.make(data, { from: data.summary.earliest, to: data.summary.latest, projects: F.projects, mergeRules: F.mergeRules, omitRules: F.omitRules }));
    const arrow = p => (p === null ? '—' : (p >= 0 ? '▲ ' : '▼ ') + fmt.num(Math.abs(p), 0) + '%');
    const cards = [];
    for (const [span, label] of [[24, 'Last 24h vs before'], [168, 'Last 7d vs before']]) {
      const c = B.burnChange(rows, quota, span, now, state.burnNorm);
      cards.push([label, arrow(c.cost.pct), fmt.usd(c.cost.now) + ' (was ' + fmt.usd(c.cost.prev) + ')' + (quota ? ' · week quota ' + arrow(c.week.pct) : '')]);
    }
    const all = data.session_days || [];
    if (quota) {
      for (const [window, label] of [['week', 'Burned this week'], ['fable', 'Fable this week']]) {
        const total = B.weekTotal(quota, window, now, state.burnNorm);
        if (total !== null) cards.push([label, fmt.num(total, 0) + '%', 'includes what resets erased']);
      }
      for (const [window, label] of [['week', 'Full week ≈'], ['5h', 'Full 5h window ≈']]) {
        const v = B.quotaValue(all, quota, window);
        if (v) cards.push([label, fmt.usd(v.usd), 'estimate, promo removed']);
      }
    }
    const weeks = quota ? B.quotaWeeks(all, quota).reverse() : [];
    return html`
      <${ui.Card} title="Burn" help="Quota percentages are account-wide and ignore the project filter; dollars follow it.">
        <div class="mini">${cards.map(([label, value, sub]) => html`<div><div class="muted small">${label}</div><b>${value}</b><div class="muted small">${sub}</div></div>`)}</div>
        ${weeks.length > 0 && html`<${ui.Table} limit=${8} rows=${weeks} columns=${[
          { key: 'from', label: 'Week from', render: w => fmt.stamp(CC.wall(data.summary, w.from)) + (w.partial ? ' (incomplete)' : '') },
          { key: 'burned', label: 'Burned (normal quota)', num: true, render: w => fmt.num(w.burned, 0) + '%' },
          { key: 'usd', label: 'Full week ≈', num: true, render: w => (w.usd ? fmt.usd(w.usd) : '—') },
        ]} />`}
        ${quota && html`<p class="muted small">Estimates use only this machine’s transcripts, so usage elsewhere on the account makes them too low.
          ${quota.costs_complete === false ? ' No window estimate: this report was made with --project.' : ''}
          ${(quota.notes || []).map(note => ' ' + note + '.')}</p>`}
      <//>`;
  }

  function movers(data, F) {
    if (!F.previous()) return null;
    const blocks = [['project', 'Projects'], ['model', 'Models'], ['skill', 'Skills']].map(([dim, title]) => {
      const rows = CC.select.breakdown.rank(data, F, dim, 'cost').filter(r => r.prev !== null)
        .map(r => ({ ...r, change: r.compared - r.prev })).filter(r => Math.abs(r.change) > 0.005)
        .sort((a, b) => Math.abs(b.change) - Math.abs(a.change)).slice(0, 3);
      return { dim, title, rows };
    }).filter(b => b.rows.length);
    if (!blocks.length) return null;
    return html`
      <${ui.Card} title="Biggest changes from the previous period" note="cost">
        <div class="movers">${blocks.map(b => html`<div><h3>${b.title}</h3>${b.rows.map(r => html`
          <button type="button" class="mover" onClick=${() => CC.state.set({ tab: 'breakdown', dim: b.dim, metric: 'cost', picks: [r.key] })}>
            <span class="name">${r.key}</span>
            <span class=${'delta ' + (r.change >= 0 ? 'up' : 'down')}>${r.change >= 0 ? '+' : '−'}${fmt.usd(Math.abs(r.change))}</span>
          </button>`)}</div>`)}</div>
      <//>`;
  }

  function Now({ data, F, state }) {
    const k = useMemo(() => kpis(data, F, state), [data, state]);
    const B = useMemo(() => CC.select.burn.make(data), [data]);
    const now = Math.floor(Date.now() / 1000);
    const generated = Date.parse(String(data.summary.generated_at).replace(' ', 'T') + 'Z') / 1000;
    const asOf = Math.min(now, generated - CC.offsetAt(data.summary, generated));
    const t = k.cur;
    const small = [
      ['Replies', t.replies === null ? '—' : fmt.int(t.replies)], ['Sessions', t.sessions === null ? '—' : fmt.int(t.sessions)],
      ['Input / output', fmt.tokens(t.tokens.input) + ' / ' + fmt.tokens(t.tokens.output)],
      ['Cache hit', t.cacheHit === null ? '—' : fmt.num(t.cacheHit * 100, 1) + '%'],
      ['Avg / day', fmt.hours(t.avgPerDaySec)], ['Events', t.messages === null ? '—' : fmt.int(t.messages)],
    ];
    if (t.unattributed > 0) small.push(['Unattributed (recorded by Claude Code, not in transcripts)', fmt.usd(t.unattributed)]);
    const unpriced = data.summary.unpriced || [];
    return html`
      ${unpriced.length > 0 && html`<div class="banner">No price for ${unpriced.map(u => u.model + ' (' + fmt.tokens(u.tokens) + ' tokens)').join(', ')}:
        these tokens are not in any cost figure.</div>`}
      <div class="kpis">${k.cards.map(c => html`<${ui.Kpi} ...${c} />`)}</div>
      ${quotaPanel(data, F, state, B, asOf)}
      <div class="strip">${small.map(([label, value]) => html`<span><span class="muted">${label}</span> <b>${value}</b></span>`)}</div>
      ${movers(data, F)}
      ${burnDetails(data, F, state, B, asOf)}`;
  }

  CC.views = CC.views || {};
  CC.views.now = { label: 'Overview', component: Now };
})();
