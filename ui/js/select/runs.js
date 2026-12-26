// Runs: how long the agent is left to work, and what landed. Pure: data and a filter in, rows out.
(() => {
  const CC = globalThis.CC;
  const D = CC.date;
  const PLAIN = '(plain prompt)';
  const HEAT_MIN_HOURS = 2; // an hour of the week worked in once or twice says nothing about habits
  const OUTCOME_MIN_HOURS = 10; // fewer tracked agent hours give no rate: a small denominator swings wildly
  const OUTCOME_ROLL = 4;
  const METRICS = {
    landed: { label: 'merges', count: w => w.landed || 0, stack: [['merged_prs', 'merged PRs'], ['other_merges', 'other merges']] },
    prs: { label: 'merged PRs', count: w => w.merged_prs || 0, stack: [['merged_prs', 'merged PRs']] },
    commits: { label: 'commits', count: w => w.commits || 0, stack: [['commits', 'commits']] },
  };

  // Nearest rank on an ascending array: the same rule cc-stats uses for data.json.
  const pct = (sorted, p) => (sorted.length ? sorted[Math.min(Math.floor(sorted.length * p), sorted.length - 1)] : 0);

  function weeks(from, to) {
    const out = [];
    for (let w = D.weekStart(from); w <= to; w = D.add(w, 7)) out.push(w);
    return out;
  }

  const filtered = (data, F) => (data.runs || [])
    .filter(r => r.date >= F.from && r.date <= F.to && F.has(r.project))
    .map(r => ({ ...r, project: F.name(r.project) }));

  // name -> runs. 'trigger': by what started the run. 'skill': by every skill used in it.
  function groups(runs, mode) {
    const out = new Map();
    for (const r of runs) {
      const names = mode === 'skill' ? [...new Set([r.trigger, ...(r.skills || [])])].filter(n => n !== PLAIN) : [r.trigger];
      for (const n of names) {
        if (!out.has(n)) out.set(n, []);
        out.get(n).push(r);
      }
    }
    return out;
  }

  // name -> first date it was ever seen, over all runs (not only those in the filter)
  function firstSeen(data) {
    const seen = new Map();
    let latest = '';
    for (const r of data.runs || []) {
      if (r.date > latest) latest = r.date;
      for (const n of [r.trigger, ...(r.skills || [])]) {
        if (!seen.has(n) || r.date < seen.get(n)) seen.set(n, r.date);
      }
    }
    return { seen, latest };
  }

  function summarize(name, runs, history) {
    const d = runs.map(r => r.dur_sec).sort((a, b) => a - b);
    const hours = d.reduce((a, b) => a + b, 0) / 3600;
    const interrupts = runs.reduce((a, r) => a + (r.interrupts || 0), 0);
    const last = runs.reduce((a, r) => (r.date > a ? r.date : a), runs[0].date);
    const over10 = d.filter(x => x > 600).length * 100 / d.length;
    const first = history.seen.get(name) || runs[0].date;
    return {
      name, runs: d.length, median: pct(d, 0.5), p90: pct(d, 0.9), p99: pct(d, 0.99), max: d[d.length - 1],
      hours, over10, interrupts, intPerHour: hours > 0 ? interrupts / hours : 0,
      endedByInterrupt: runs.filter(r => r.ended_by_interrupt).length * 100 / d.length,
      last, first, isNew: D.day(history.latest) - D.day(first) <= 14,
      runner: d.length >= 5 && over10 >= 30,
    };
  }

  // Weekly median / P90 / hours of one group. `ok`: enough runs to trust the point.
  function weekly(runs, weekList, minRuns) {
    const by = new Map(weekList.map(w => [w, []]));
    for (const r of runs) {
      const bucket = by.get(D.weekStart(r.date));
      if (bucket) bucket.push(r.dur_sec);
    }
    return weekList.map(w => {
      const d = by.get(w).sort((a, b) => a - b);
      return { week: w, n: d.length, median: pct(d, 0.5), p90: pct(d, 0.9), hours: d.reduce((a, b) => a + b, 0) / 3600, ok: d.length >= minRuns };
    });
  }

  // The groups to chart: enough runs, most hours first, a pinned one ahead of them.
  function charted(rows, { min, plain, pinned, top }) {
    let out = rows.filter(r => r.runs >= min && (plain || r.name !== PLAIN)).sort((a, b) => b.hours - a.hours);
    const first = out.find(r => r.name === pinned);
    if (first) out = [first, ...out.filter(r => r !== first)];
    return out.slice(0, top);
  }

  // Weekly agent hours by trigger (never by skill: a stack must not count a run twice).
  function stackedHours(runs, weekList) {
    const totals = [...groups(runs, 'trigger')]
      .map(([name, rs]) => ({ name, hours: rs.reduce((a, r) => a + r.dur_sec, 0) }))
      .sort((a, b) => b.hours - a.hours);
    const top = totals.slice(0, 6).map(r => r.name);
    const series = new Map([...top, 'other'].map(n => [n, new Array(weekList.length).fill(0)]));
    const at = new Map(weekList.map((w, i) => [w, i]));
    for (const r of runs) {
      const i = at.get(D.weekStart(r.date));
      if (i !== undefined) series.get(top.includes(r.trigger) ? r.trigger : 'other')[i] += r.dur_sec / 3600;
    }
    return [...top, 'other'].filter(n => series.get(n).some(v => v > 0)).map(name => ({ name, hours: series.get(name) }));
  }

  const hasSubagents = data => {
    const w = (data.runs_weekly_total || [])[0];
    return !!w && w.avg_parallel_all !== undefined;
  };

  // Agents working at once, per week. Counted by cc-stats over all projects.
  function parallelism(data, weekList, withSubagents) {
    const by = new Map((data.runs_weekly_total || []).map(w => [w.week, w]));
    const counted = withSubagents && hasSubagents(data);
    const pick = key => weekList.map(w => {
      const v = (by.get(w) || {})[key];
      return v === undefined ? null : v;
    });
    const series = [
      { name: counted ? 'average, subagents counted' : 'average while any agent ran', values: pick(counted ? 'avg_parallel_all' : 'avg_parallel') },
      { name: counted ? 'peak at once, subagents counted' : 'peak at once', values: pick(counted ? 'peak_parallel_all' : 'peak_parallel'), peak: true },
    ];
    if (counted) series.push({ name: 'for comparison: average, main sessions only', values: pick('avg_parallel'), faint: true });
    return { counted, series };
  }

  // 7 × 24 cells of runs_heat; `shown` is false under HEAT_MIN_HOURS.
  function heat(data) {
    const at = new Map((data.runs_heat || []).map(c => [c.weekday * 24 + c.hour, c]));
    if (!at.size) return null;
    const cells = Array.from({ length: 168 }, (_, i) => {
      const c = at.get(i) || { hours: 0, avg_parallel: 0, peak_parallel: 0 };
      return { weekday: Math.floor(i / 24), hour: i % 24, hours: c.hours, avg: c.avg_parallel, peak: c.peak_parallel, shown: c.hours >= HEAT_MIN_HOURS };
    });
    const top = cells.reduce((a, c) => (c.shown ? Math.max(a, c.avg) : a), 0) || 1;
    return { cells: cells.map(c => ({ ...c, strength: c.shown ? Math.min(1, c.avg / top) : 0 })), top };
  }

  // What landed, per week of the filter. null when the data has no git section at all.
  function outcomes(data, weekList, metric) {
    const git = data.runs_git;
    if (!git) return null;
    if (!git.enabled) return { enabled: false };
    const m = METRICS[metric] || METRICS.landed;
    const by = new Map((data.runs_weekly_total || []).map(w => [w.week, w]));
    // rates pool only the weeks on screen: a trailing window must not reach outside them
    const rows = weekList.map(w => by.get(w) || { week: w, hours_tracked: 0 });
    const sum = (list, f) => list.reduce((a, w) => a + (f(w) || 0), 0);
    const hours = sum(rows, w => w.hours_tracked);
    const total = sum(rows, m.count);
    const weeklyRate = rows.map(w => (w.hours_tracked >= OUTCOME_MIN_HOURS ? m.count(w) / w.hours_tracked : null));
    const trailing = rows.map((_, i) => {
      const window = rows.slice(Math.max(0, i - OUTCOME_ROLL + 1), i + 1);
      const h = sum(window, w => w.hours_tracked);
      return h >= OUTCOME_MIN_HOURS ? sum(window, m.count) / h : null;
    });
    return {
      enabled: true,
      label: m.label,
      stack: m.stack.map(([key, name]) => ({ name, values: rows.map(w => w[key] || 0) })),
      weekly: weeklyRate,
      trailing,
      landed: sum(rows, w => w.landed), prs: sum(rows, w => w.merged_prs), merges: sum(rows, w => w.other_merges),
      commits: sum(rows, w => w.commits), hours, total,
      perHour: hours >= OUTCOME_MIN_HOURS ? total / hours : null,
      git,
    };
  }

  CC.select.runs = { PLAIN, METRICS, ROLL: OUTCOME_ROLL, pct, weeks, filtered, groups, firstSeen, summarize, weekly, charted, stackedHours, hasSubagents, parallelism, heat, outcomes };
})();
