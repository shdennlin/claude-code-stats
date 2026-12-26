// "How long do I leave it running, and what comes out?"
(() => {
  const CC = globalThis.CC;
  const { html, useMemo } = globalThis.htmPreact || {};
  const ui = CC.ui, fmt = CC.format;
  const DAY = 86400;
  const C = () => CC.charts.COLORS;
  const PALETTE = ['#7c9eff', '#a978ff', '#5dd39e', '#f5a35d', '#f06c6c', '#4fc3d9', '#d9c24f', '#c77dba'];
  const num = (value, fallback) => (Number(value) > 0 ? Number(value) : fallback);

  function Heat({ data }) {
    const R = CC.select.runs, heat = R.heat(data);
    if (!heat) return null;
    const days = CC.charts.heatmap.DAYS;
    return html`
      <${ui.Card} title="When agents work together" help="Average agents working by weekday and local hour, over all data and all projects. Cells with under 2 hours are blank.">
        <div class="heat">
          <div></div>${Array.from({ length: 24 }, (_, h) => html`<div class="heat-lab">${h % 3 === 0 ? h : ''}</div>`)}
          ${days.map((day, wd) => html`<div class="heat-lab">${day}</div>${heat.cells.slice(wd * 24, wd * 24 + 24).map(c => html`
            <div class="heat-cell" style=${{ background: c.shown ? 'rgba(124,158,255,' + (0.08 + 0.92 * c.strength).toFixed(2) + ')' : 'transparent' }}
              title=${day + ' ' + String(c.hour).padStart(2, '0') + ':00 · ' + (c.shown ? 'avg ' + fmt.num(c.avg, 2) + ' agents · peak ' + c.peak + ' · ' + fmt.num(c.hours, 1) + ' h' : 'too little time to read (' + fmt.num(c.hours, 1) + ' h)')}>
              ${c.shown ? fmt.num(c.avg, 1) : ''}</div>`)}`)}
        </div>
      <//>`;
  }

  function Outcomes({ data, weeks, state }) {
    const R = CC.select.runs, out = R.outcomes(data, weeks, state.runsOutcome);
    if (!out) return null;
    if (!out.enabled) return html`<${ui.Card} title="What landed"><p class="muted">Git was not read (cc-stats ran with --no-git).</p><//>`;
    const colors = { 'merged PRs': C().parallel, 'other merges': C().union, commits: C().agentMain };
    const count = CC.charts.ranked.lines(weeks, out.stack.map(s => ({ name: s.name, values: s.values, color: colors[s.name] })), { format: v => fmt.int(v), type: 'bar', stack: 'landed' });
    const rate = CC.charts.ranked.lines(weeks, [
      { name: 'week', values: out.weekly, color: C().union, symbol: true, width: 0 },
      { name: R.ROLL + '-week trailing', values: out.trailing, color: C().parallel, width: 2 }], { format: v => fmt.num(v, 2) });
    const subject = data.runs_git.prs_by_subject_only;
    const cards = [
      ['Merges landed', fmt.int(out.landed), fmt.int(out.prs) + ' PRs + ' + fmt.int(out.merges) + ' other merges'],
      ['Commits', fmt.int(out.commits), 'for comparison'],
      ['Tracked agent hours', fmt.num(out.hours, 1), 'in projects with a git repo here'],
      ['Per agent hour (' + out.label + ')', out.perHour === null ? 'n/a' : fmt.num(out.perHour, 2), fmt.int(out.total) + ' ' + out.label],
      ['Coverage', fmt.int(out.git.projects_tracked) + ' / ' + fmt.int(out.git.projects_total), 'projects with a repo here, ' + fmt.int(out.git.repos) + ' repos'],
    ];
    return html`
      <${ui.Card} title="What landed" help="From local git history, all projects. A merge is yours when a commit of yours came in with it."
        actions=${html`<${ui.Seg} label="Outcome" options=${Object.entries(R.METRICS).map(([k, m]) => [k, m.label])} value=${state.runsOutcome}
          onChange=${v => CC.state.set({ runsOutcome: v })} />`}>
        <div class="mini">${cards.map(([label, value, sub]) => html`<div><div class="muted small">${label}</div><b>${value}</b><div class="muted small">${sub}</div></div>`)}</div>
        <div class="grid two"><${ui.Chart} id="outcome-count" option=${count} height=${230} /><${ui.Chart} id="outcome-rate" option=${rate} height=${230} /></div>
        <p class="muted small">Counts are yours only${(out.git.authors || []).length ? ' (' + out.git.authors.join(', ') + ')' : ''}. Merges are read from main, master, develop,
          dev, development and trunk. A repo whose path no longer exists here is invisible.
          ${subject ? ' ' + fmt.int(subject) + ' PR(s) are known only from a “(#123)” subject.' : ''}</p>
      <//>`;
  }

  function Runs({ data, F, state }) {
    const R = CC.select.runs;
    if (!(data.runs || []).length) return html`<${ui.Card}><${ui.Empty} text="No runs in this data." /><//>`;
    const runs = useMemo(() => R.filtered(data, F), [data, state]);
    const history = useMemo(() => R.firstSeen(data), [data]);
    const groups = useMemo(() => R.groups(runs, state.runsGroup), [runs, state.runsGroup]);
    const rows = useMemo(() => [...groups].map(([name, rs]) => R.summarize(name, rs, history)), [groups]);
    const weeks = R.weeks(F.from, F.to);
    const min = num(state.runsMin, 5), minWeek = num(state.runsMinWeek, 3);
    const charted = R.charted(rows, { min, plain: state.runsPlain, pinned: state.runsPinned, top: num(state.runsTop, 4) });
    const durations = runs.map(r => r.dur_sec).sort((a, b) => a - b);
    const total = durations.reduce((a, b) => a + b, 0);
    const long = durations.filter(d => d > 600);
    const interrupts = runs.reduce((a, r) => a + (r.interrupts || 0), 0);
    const nothing = !runs.length;
    const sources = runs.reduce((a, r) => { a[r.dur_source] = (a[r.dur_source] || 0) + 1; return a; }, {});
    const share = key => (runs.length ? fmt.num((sources[key] || 0) / runs.length * 100, 0) + '%' : '—');
    const wall = t => CC.wall(data.summary, t);
    const from = CC.date.day(F.from) * DAY, to = (CC.date.day(F.to) + 1) * DAY;
    const stacked = CC.charts.ranked.lines(weeks, R.stackedHours(runs, weeks).map((s, i) => ({ name: s.name, values: s.hours, area: true,
      color: s.name === 'other' ? '#5a6275' : PALETTE[i % PALETTE.length] })), { format: v => fmt.num(v, 1) + 'h', stack: 'hours' });
    const par = R.parallelism(data, weeks, state.runsSubagents);
    const parOption = CC.charts.ranked.lines(weeks, par.series.map(s => ({ name: s.name, values: s.values, step: s.peak, dashed: s.peak,
      color: s.peak ? C().agentMain : s.faint ? C().muted : C().union, symbol: !s.faint })), { format: v => fmt.num(v, 1) });
    const set = key => value => CC.state.set({ [key]: value });
    const cards = [
      ['Runs', fmt.int(runs.length), 'the agent answered a prompt of yours'],
      ['Agent hours', fmt.num(total / 3600, 1), 'recorded turn time where there is one'],
      ['Median run', fmt.duration(R.pct(durations, 0.5)), 'P90 ' + fmt.duration(R.pct(durations, 0.9)) + ' · P99 ' + fmt.duration(R.pct(durations, 0.99))],
      ['Runs over 10 min', fmt.int(long.length), fmt.num(total ? long.reduce((a, b) => a + b, 0) * 100 / total : 0, 0) + '% of agent hours'],
      ['Interrupts / agent hour', fmt.num(total ? interrupts / (total / 3600) : 0, 2), fmt.int(interrupts) + ' markers'],
    ];
    const columns = [
      { key: 'name', label: state.runsGroup === 'skill' ? 'Skill' : 'Trigger', render: r => html`<span>${r.name}</span>
          ${r.runner && html`<span class="badge">runner</span>`}${r.isNew && html`<span class="badge new">new</span>`}` },
      { key: 'runs', label: 'Runs', num: true },
      { key: 'median', label: 'Median', num: true, render: r => fmt.duration(r.median) },
      { key: 'p90', label: 'P90', num: true, render: r => fmt.duration(r.p90) },
      { key: 'p99', label: 'P99', num: true, render: r => fmt.duration(r.p99) },
      { key: 'max', label: 'Max', num: true, render: r => fmt.duration(r.max) },
      { key: 'hours', label: 'Hours', num: true, render: r => fmt.num(r.hours, 1) },
      { key: 'over10', label: '> 10 min', num: true, render: r => fmt.num(r.over10, 0) + '%' },
      { key: 'intPerHour', label: 'Int./h', num: true, render: r => fmt.num(r.intPerHour, 2) },
      { key: 'trend', label: 'Weekly median', sortable: false, render: r => html`<${ui.Spark} values=${R.weekly(groups.get(r.name), weeks, 1).map(w => w.median)} />` },
      { key: 'last', label: 'Last', num: true, value: r => r.last },
    ];
    const number = (label, key, fallback) => html`<label class="muted small">${label}
      <input type="number" min="1" value=${state[key]} onChange=${e => CC.state.set({ [key]: num(e.currentTarget.value, fallback) })} /></label>`;
    if (nothing) return html`<${ui.Card}><${ui.Empty} text="No runs in this date range and project selection." /><//>`;
    return html`
      <div class="mini top">${cards.map(([label, value, sub]) => html`<div><div class="muted small">${label}</div><b>${value}</b><div class="muted small">${sub}</div></div>`)}</div>
      <p class="muted small">Run time comes from Claude Code’s own turn records (${share('recorded')} of runs), from gaps between events where there is none
        (${share('gaps')}), or both (${share('mixed')}).</p>
      <div class="controls">
        <${ui.Seg} label="Group by" options=${[['trigger', 'By trigger'], ['skill', 'By skill']]} value=${state.runsGroup}
          onChange=${v => CC.state.set({ runsGroup: v, runsPinned: null })} />
        ${number('Min runs', 'runsMin', 5)} ${number('Charts', 'runsTop', 4)} ${number('Min runs per week', 'runsMinWeek', 3)}
        <${ui.Check} label="Chart plain prompts" checked=${state.runsPlain} onChange=${set('runsPlain')} />
      </div>
      <${ui.Card} title="How long you let it run" help="Each dot is a run; lines are the weekly median and P90. Hollow dots are runs you interrupted.">
        ${charted.length ? html`<div class="multiples">${charted.map(r => html`<div>
          <h3>${r.name}${r.runner && html`<span class="badge">runner</span>`}${r.isNew && html`<span class="badge new">new</span>`}</h3>
          <div class="muted small">${r.runs} runs · median ${fmt.duration(r.median)} · P90 ${fmt.duration(r.p90)} · ${fmt.num(r.hours, 1)} h · ${fmt.num(r.endedByInterrupt, 0)}% ended by your interrupt</div>
          <${ui.Chart} option=${CC.charts.ranked.runDots(groups.get(r.name), R.weekly(groups.get(r.name), weeks, minWeek), { from, to, wall })} height=${200} />
        </div>`)}</div>` : html`<${ui.Empty} text=${'No trigger has at least ' + min + ' runs in this window.'} />`}
      <//>
      <div class="grid two">
        <${ui.Card} title="Agent hours per week"><${ui.Chart} id="runs-hours" option=${stacked} height=${250} /><//>
        <${ui.Card} title="Agents at once" note=${par.counted ? 'all projects, sub-agents counted' : 'all projects, main sessions only'}
          actions=${html`<${ui.Check} label="Count sub-agents" checked=${state.runsSubagents && R.hasSubagents(data)} disabled=${!R.hasSubagents(data)} onChange=${set('runsSubagents')} />`}>
          <${ui.Chart} id="runs-parallel" option=${parOption} height=${250} /><//>
      </div>
      <${Outcomes} data=${data} weeks=${weeks} state=${state} />
      <${ui.Card} title="Triggers" note="click a row to chart it first">
        <${ui.Table} columns=${columns} rows=${rows.filter(r => r.runs >= min)} sort=${state.runsSort} onSort=${set('runsSort')} keyOf=${r => r.name}
          onRow=${r => CC.state.set({ runsPinned: state.runsPinned === r.name ? null : r.name })} />
      <//>
      <${Heat} data=${data} />`;
  }

  CC.views = CC.views || {};
  CC.views.runs = { label: 'Runs & outcomes', component: Runs };
})();
