// ---------- filtered computation ----------
function inRange(d) { return d >= state.from && d <= state.to; }

function computeFiltered() {
  const merged = mergedSessions();
  const f = {
    active: 0, sessions: 0, messages: 0, cost: 0,
    tokens: {input:0, output:0, cache_create_5m:0, cache_create_1h:0, cache_read:0, iterations:0},
    days: 0,
  };
  const sessions = sessionsInRange(merged.sessions, state.from, state.to)
    .filter(s => state.projects.has(s.project));
  f.sessions = sessions.length;
  for (const s of sessions) {
    f.active += s.active_sec;
    f.messages += s.messages;
    f.cost += s.cost_usd;
    f.tokens.input += s.tokens.input;
    f.tokens.output += s.tokens.output;
    f.tokens.cache_create_5m += s.tokens.cache_create_5m;
    f.tokens.cache_create_1h += s.tokens.cache_create_1h;
    f.tokens.cache_read += s.tokens.cache_read;
    f.tokens.iterations += s.tokens.iterations;
  }
  const a = new Date(state.from), b = new Date(state.to);
  f.days = Math.max(1, Math.round((b - a) / 86400000) + 1);

  const daily = [];
  let unionTotal = 0;
  // map date -> union from raw DATA.daily (union is project-independent)
  const unionByDate = {};
  for (const d of DATA.daily) unionByDate[d.date] = d.active_sec_union || 0;

  for (const d of merged.daily) {
    if (!inRange(d.date)) continue;
    let active = 0;
    for (const [proj, sec] of Object.entries(d.by_project)) {
      if (state.projects.has(proj)) active += sec;
    }
    const u = unionByDate[d.date] || 0;
    // If user has selected all projects, union is exact. If subset, union shown as upper bound (cross-project).
    daily.push({date: d.date, active_sec: active, active_sec_union: u});
    unionTotal += u;
  }
  f.daily = daily;
  f.sessions_list = sessions;
  f.union = unionTotal;
  return f;
}

