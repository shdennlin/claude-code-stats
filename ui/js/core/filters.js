// The global filter: dates, projects, merge and omit rules. Every view reads the same one.
(() => {
  const CC = globalThis.CC || (globalThis.CC = {});
  const D = CC.date;

  const contains = (name, text) => !!text && name.toLowerCase().includes(text.toLowerCase());
  const ruleFor = (rules, name) => rules.find(r => contains(name, r.pattern));

  // The project's label after the merge and omit rules, or null if it is hidden.
  function namer(mergeRules, omitRules) {
    const seen = new Map();
    const omitted = name => omitRules.some(p => contains(name, p));
    const merged = name => {
      const rule = ruleFor(mergeRules, name);
      return rule ? rule.label : name;
    };
    return project => {
      if (!seen.has(project)) {
        const label = omitted(project) ? null : merged(project);
        seen.set(project, label !== null && omitted(label) ? null : label);
      }
      return seen.get(project);
    };
  }

  // For each merge rule, the projects it really takes: the first rule that fits wins, and a project
  // an omit rule hides is only counted. `sessions` is null when the report has no real folders.
  function groups(data, mergeRules, omitRules) {
    const label = namer(mergeRules, omitRules);
    const all = data.history ? data.history.folders : (data.projects || []).map(p => ({ path: p.name, sessions: null }));
    return mergeRules.map(rule => {
      const taken = all.filter(f => ruleFor(mergeRules, f.path) === rule);
      const projects = taken.filter(f => label(f.path) !== null).sort((a, b) => b.sessions - a.sessions || a.path.localeCompare(b.path));
      return { projects, hidden: taken.length - projects.length,
        sessions: data.history ? projects.reduce((n, f) => n + f.sessions, 0) : null };
    });
  }

  // The day the report was made and the minute of that day: later than this has not happened yet.
  function nowOf(data) {
    const [date, time] = String(data.summary.generated_at || '').split(' ');
    const [h, m] = (time || '00:00').split(':').map(Number);
    return date ? { date, minute: h * 60 + m } : null;
  }

  function make(data, state) {
    const F = {
      from: state.from,
      to: state.to,
      preset: state.preset || null,
      compare: !!state.compare,
      projects: state.projects ? new Set(state.projects) : null, // null: all of them
      mergeRules: state.mergeRules || [],
      omitRules: state.omitRules || [],
      cut: state.cut || null, // {date, minute}: that day counts only up to that minute
    };
    F.name = namer(F.mergeRules, F.omitRules);
    F.has = project => {
      const label = F.name(project);
      return label !== null && (F.projects === null || F.projects.has(label));
    };
    F.days = D.span(F.from, F.to);
    F.previous = () => {
      const days = F.days;
      const to = D.add(F.from, -1);
      const from = D.add(to, -(days - 1));
      if (data.summary.scan_from && from < data.summary.scan_from) return null;
      if (data.summary.earliest && to < data.summary.earliest) return null; // before any data at all
      const now = nowOf(data);
      // an unfinished last day is compared with the matching day up to the same time
      const cut = now && F.to >= now.date ? { date: D.add(now.date, -days), minute: now.minute } : null;
      return make(data, { ...state, from, to, preset: null, cut });
    };
    return F;
  }

  const PRESETS = [
    ['this_week', 'This week'], ['last_week', 'Last week'], ['7d', 'Last 7 days'], ['this_month', 'This month'],
    ['last_month', 'Last month'], ['30d', 'Last 30 days'], ['3m', 'Last 3 months'], ['6m', 'Last 6 months'],
    ['1y', 'Last 1 year'], ['all', 'All time'],
  ];

  function presetRange(preset, data) {
    const { earliest, latest } = data.summary;
    const monday = D.weekStart(latest);
    const monthStart = latest.slice(0, 8) + '01';
    let from = earliest, to = latest;
    const days = { '7d': 7, '30d': 30, '3m': 90, '6m': 180, '1y': 365 }[preset];
    if (days) from = D.add(latest, -(days - 1));
    else if (preset === 'this_week') from = monday;
    else if (preset === 'last_week') { from = D.add(monday, -7); to = D.add(monday, -1); }
    else if (preset === 'this_month') from = monthStart;
    else if (preset === 'last_month') { to = D.add(monthStart, -1); from = to.slice(0, 8) + '01'; }
    const clamp = d => (d < earliest ? earliest : d > latest ? latest : d);
    return { from: clamp(from), to: clamp(to) };
  }

  CC.filters = { groups, make, presetRange, PRESETS, now: nowOf };
})();
