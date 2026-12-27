// When the work happens: weekday × hour, averaged per occurrence, and a calendar of every day.
(() => {
  const CC = globalThis.CC;
  const D = CC.date;
  const T = () => CC.select.time;

  // hour-of-day values for every date of the filter
  function byDate(data, F, metric) {
    const out = new Map();
    const at = date => {
      if (!out.has(date)) out.set(date, new Array(24).fill(0));
      return out.get(date);
    };
    const spread = (date, [a, b]) => {
      for (let h = Math.floor(a / 60); h * 60 < b; h++) at(date)[h] += (Math.min(b, (h + 1) * 60) - Math.max(a, h * 60)) * 60;
    };
    if (metric === 'active') {
      for (const [date, intervals] of T().union(data, F)) intervals.forEach(i => spread(date, i));
    } else if (metric === 'agents') {
      // agent-seconds per hour; divided by 3600 below it is the number working at once
      for (const r of T().within(data.agent_activity, F)) r.intervals.forEach(i => spread(r.date, i));
    } else {
      const column = { cost: 'by_hour_cost', output: 'by_hour_output' }[metric] || 'by_hour_tokens';
      for (const r of T().rows(data, F)) (r[column] || []).forEach((v, h) => { at(r.date)[h] += v; });
    }
    return out;
  }

  // {cells[7][24], byHour[24], byWeekday[7], occurrences[7]}: averages per time that slot came round
  function grid(data, F, metric) {
    const { earliest, latest } = data.summary;
    const dates = D.list(F.from > earliest ? F.from : earliest, F.to < latest ? F.to : latest);
    const occurrences = new Array(7).fill(0);
    dates.forEach(d => { occurrences[D.weekday(d)] += 1; });
    const cells = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (const [date, hours] of byDate(data, F, metric)) {
      const row = cells[D.weekday(date)];
      hours.forEach((v, h) => { row[h] += metric === 'agents' ? v / 3600 : v; });
    }
    const byHour = Array.from({ length: 24 }, (_, h) => (dates.length ? cells.reduce((s, row) => s + row[h], 0) / dates.length : 0));
    cells.forEach((row, wd) => row.forEach((v, h) => { row[h] = occurrences[wd] ? v / occurrences[wd] : 0; }));
    return { cells, byHour, byWeekday: cells.map(row => row.reduce((a, b) => a + b, 0)), occurrences };
  }

  // [{date, v}] for every day of the data: the date filter does not apply, the project one does.
  function calendar(data, F, metric) {
    const { earliest, latest } = data.summary;
    const all = CC.filters.make(data, { from: earliest, to: latest, projects: F.projects, mergeRules: F.mergeRules, omitRules: F.omitRules });
    const values = byDate(data, all, metric);
    return D.list(earliest, latest).map(date => ({
      date,
      v: (values.get(date) || []).reduce((a, b) => a + b, 0) / (metric === 'agents' ? 3600 : 1),
    }));
  }

  CC.select.rhythm = { grid, calendar };
})();
