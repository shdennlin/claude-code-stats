// "What happened then, and how did everything move together?"
(() => {
  const CC = globalThis.CC;
  const { html, useMemo, useState } = globalThis.htmPreact || {};
  const ui = CC.ui, fmt = CC.format;
  const DAY = 86400;
  const TRACKS = [['cost', 'Cost'], ['tokens', 'Tokens'], ['union', 'Active hours'], ['agents', 'Agent hours'],
    ['parallel', 'Parallelism'], ['quota', 'Quota'], ['merges', 'Merged']];
  const HOURS = { '1h': 1, '3h': 3, '1d': 24, '1w': 168 };

  // auto: the finest step that still reads at this span
  const autoBucket = days => (days <= 3 ? '1h' : days <= 14 ? '3h' : days <= 180 ? '1d' : '1w');

  function build(data, F, state, bucket) {
    const T = CC.select.time, C = CC.charts.COLORS;
    const before = state.compare ? F.previous() : null;
    const get = (filter, metric) => T.series(data, filter, { bucket, metric });
    // the previous period drawn at the same position within this one
    const ghost = (metric, color) => {
      if (!before) return [];
      const shift = (CC.date.day(F.from) - CC.date.day(before.from)) * DAY;
      return [{ name: 'previous period', color, type: 'line', dashed: true, data: get(before, metric).map(p => [p.t + shift, p.v]) }];
    };
    const simple = (key, title, format, color, type) => ({ key, title, format,
      series: [{ name: title, color, type, data: get(F, key).map(p => [p.t, p.v]) }, ...ghost(key, color)] });
    const hours = v => fmt.num(v / 3600, v >= 36000 ? 0 : 1) + 'h';
    const tracks = [];
    for (const [key, title] of TRACKS) {
      if (state.hidden.includes(key)) continue;
      if (key === 'cost') tracks.push(simple('cost', title, fmt.usd, C.cost));
      else if (key === 'tokens') tracks.push(simple('tokens', title, fmt.tokens, C.tokens));
      else if (key === 'union') tracks.push(simple('union', title, hours, C.union));
      else if (key === 'parallel') tracks.push(simple('parallel', title, v => fmt.num(v, 2) + '×', C.parallel, 'line'));
      else if (key === 'merges') {
        if (data.runs_git && data.runs_git.enabled) tracks.push(simple('merges', title, v => fmt.int(v), C.merges));
      } else if (key === 'agents') {
        const stacked = (metric, name, color) => ({ name, color, stack: 'agents', data: get(F, metric).map(p => [p.t, p.v]) });
        tracks.push({ key, title: title + ' (main + sub-agent)', format: hours,
          series: [stacked('agentMain', 'main agent', C.agentMain), stacked('agentSub', 'sub-agents', C.agentSub)] });
      } else if (CC.select.burn.sampled(data)) {
        tracks.push(quotaTrack(data, F, state, bucket));
      }
    }
    return tracks;
  }

  function quotaTrack(data, F, state, bucket) {
    const C = CC.charts.COLORS, quota = data.quota;
    const B = CC.select.burn.make(data);
    const wall = t => CC.wall(data.summary, t);
    const now = CC.filters.now(data);
    const until = now ? CC.date.day(now.date) * DAY + now.minute * 60 : Infinity;
    const unix = until - CC.offsetAt(data.summary, until);
    const buckets = B.burnBuckets([], quota, HOURS[bucket], F.from, F.to, state.burnNorm, Number.isFinite(unix) ? unix : undefined);
    const lines = [['week', 'week', C.week], ['h5', '5h', C.h5], ['fable', 'Fable', C.fable]]
      .filter(([key]) => buckets.some(b => b[key] !== null))
      .map(([key, name, color]) => ({ name: name + ' %/h', color, type: 'line', data: buckets.map(b => [wall(b.start), b[key]]) }));
    const from = CC.date.day(F.from) * DAY, to = (CC.date.day(F.to) + 1) * DAY;
    return {
      key: 'quota', title: 'Quota percent per hour (account-wide)', format: v => fmt.num(v, 1) + '%',
      series: lines.length ? lines : [{ name: 'no samples', color: C.muted, type: 'line', data: [] }],
      lines: quota.resets.map(r => ({ t: wall(r.t), kind: r.kind })).filter(r => r.t >= from && r.t < to)
        .map(r => ({ ...r, ...CC.charts.RESETS[r.kind], label: r.kind === 'scheduled' ? '' : CC.charts.RESETS[r.kind].label })),
      areas: quota.promos.map(p => ({ from: Math.max(from, wall(p.from)), to: Math.min(to, wall(p.to)), label: p.mult + 'x quota' }))
        .filter(a => a.to > a.from),
    };
  }

  // Totals and leaders of one day, for the side panel.
  function DayPanel({ data, date, F, onClose }) {
    const day = CC.filters.make(data, { from: date, to: date, projects: F.projects, mergeRules: F.mergeRules, omitRules: F.omitRules });
    const t = CC.select.time.totals(data, day);
    const projects = CC.select.breakdown.rank(data, day, 'project', 'cost').slice(0, 5);
    const sessions = CC.select.breakdown.sessions(data, day).sort((a, b) => b.cost_usd - a.cost_usd).slice(0, 5);
    return html`
      <aside class="side" aria-label="That day">
        <header class="card-head"><h2>${date}</h2><div class="actions"><button type="button" onClick=${onClose} aria-label="Close">×</button></div></header>
        <p><b>${fmt.usd(t.cost)}</b> · ${fmt.hours(t.unionSec)} active · ${fmt.tokens(CC.totalTokens(t.tokens))} tokens${t.merges ? ' · ' + t.merges + ' merged' : ''}</p>
        <h3>Top projects</h3>
        ${projects.map(p => html`<div class="row"><span class="name">${p.key}</span><span>${fmt.usd(p.value)}</span></div>`)}
        <h3>Top sessions</h3>
        ${sessions.map(s => html`<button type="button" class="mover" onClick=${() => CC.state.set({ tab: 'sessions', sesFilter: s.session_id, from: date, to: date })}>
          <span class="name">${s.title || s.session_id.slice(0, 8)}</span><span>${fmt.usd(s.cost_usd)}</span></button>`)}
        <button type="button" class="link" onClick=${() => CC.state.set({ from: date, to: date })}>Filter every page to this day</button>
      </aside>`;
  }

  function Timeline({ data, F, state }) {
    const [zoom, setZoom] = useState(null); // [wallSec, wallSec] or null for everything
    const [picked, setPicked] = useState(null);
    const from = CC.date.day(F.from) * DAY, to = (CC.date.day(F.to) + 1) * DAY;
    const view = zoom && zoom[1] > from && zoom[0] < to ? zoom : null;
    const span = view ? (view[1] - view[0]) / DAY : F.days;
    const bucket = state.bucket === 'auto' ? autoBucket(Math.ceil(span)) : state.bucket;
    const tracks = useMemo(() => build(data, F, state, bucket), [data, state, bucket]);
    const option = useMemo(() => CC.charts.timeline.option(tracks, { from, to, step: HOURS[bucket] * 3600, zoom: view }), [tracks, view && view[0], view && view[1]]);
    const events = {
      datazoom: (_, chart) => {
        const z = chart.getOption().dataZoom[0];
        const a = z.startValue !== undefined && z.startValue !== null ? z.startValue / 1000 : from + (to - from) * z.start / 100;
        const b = z.endValue !== undefined && z.endValue !== null ? z.endValue / 1000 : from + (to - from) * z.end / 100;
        setZoom(z.start <= 0.01 && z.end >= 99.99 ? null : [a, b]);
      },
      click: e => { if (e.value) setPicked(new Date(e.value[0]).toISOString().slice(0, 10)); },
    };
    const toggle = (key, on) => CC.state.set({ hidden: on ? state.hidden.filter(k => k !== key) : [...state.hidden, key] });
    const apply = () => {
      const day = t => new Date(t * 1000).toISOString().slice(0, 10);
      CC.state.set({ from: day(Math.max(from, view[0] + HOURS[bucket] * 1800)), to: day(Math.min(to, view[1]) - 1) });
      setZoom(null);
    };
    if (!CC.select.time.rows(data, F).length) return html`<${ui.Card} title="Timeline"><${ui.Empty} /><//>`;
    return html`
      <${ui.Card} title="Timeline" help="Every track shares one time axis: the same position is the same moment. Scroll or pinch to zoom, drag to move, click a point for that day."
        note=${'step ' + bucket}
        actions=${html`<${ui.Seg} label="Step" options=${[['auto', 'Auto'], ['1h', '1h'], ['3h', '3h'], ['1d', '1d'], ['1w', '1w']]} value=${state.bucket}
          onChange=${v => CC.state.set({ bucket: v })} />
          ${CC.select.burn.sampled(data) && html`<${ui.Seg} label="Quota units" options=${[[false, 'Actual'], [true, 'Normal quota']]} value=${state.burnNorm}
            onChange=${v => CC.state.set({ burnNorm: v })} />`}`}>
        <div class="toggles">${TRACKS.filter(([key]) => (key !== 'quota' || CC.select.burn.sampled(data)) && (key !== 'merges' || (data.runs_git && data.runs_git.enabled)))
          .map(([key, label]) => html`<${ui.Check} label=${label} checked=${!state.hidden.includes(key)} onChange=${on => toggle(key, on)} />`)}
          ${view && html`<button type="button" onClick=${apply}>Use this range as the filter</button>
            <button type="button" class="link" onClick=${() => setZoom(null)}>Show all</button>`}</div>
        <div class=${picked ? 'with-side' : ''}>
          ${tracks.length ? html`<${ui.Chart} id="timeline-chart" option=${option} height=${CC.charts.timeline.height(tracks)} onEvent=${events} />`
            : html`<${ui.Empty} text="Every track is switched off." />`}
          ${picked && html`<${DayPanel} data=${data} date=${picked} F=${F} onClose=${() => setPicked(null)} />`}
        </div>
      <//>`;
  }

  CC.views = CC.views || {};
  CC.views.timeline = { label: 'Timeline', component: Timeline };
})();
