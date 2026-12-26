// ---------- rebuild (project list changes) ----------
function rebuild() {
  const merged = mergedSessions();
  const projInRange = aggregateProjects(merged.sessions, state.from, state.to);
  const newSelected = new Set();
  if (state.allSelected) {
    // sticky: keep every project in the new range selected
    for (const p of projInRange) newSelected.add(p.name);
  } else {
    const prevHad = state.projects.size > 0;
    for (const p of projInRange) {
      if (!prevHad || state.projects.has(p.name)) newSelected.add(p.name);
    }
    // Safety: prior selection had nothing intersecting the new range — fall back to all.
    if (prevHad && newSelected.size === 0 && projInRange.length > 0) {
      for (const p of projInRange) newSelected.add(p.name);
    }
  }
  state.projects = newSelected;
  renderProjectList(projInRange);
  render();
}

function mergedSessions() {
  const sessions = (DATA.session_days || DATA.sessions)
    .filter(s => !isOmitted(s.project))
    .map(s => ({...s, project: applyMerge(s.project)}))
    .filter(s => !isOmitted(s.project));
  const dailyByProj = DATA.daily.map(d => {
    const by = {};
    const byU = {};
    for (const [proj, sec] of Object.entries(d.by_project || {})) {
      if (isOmitted(proj)) continue;
      const m = applyMerge(proj);
      if (isOmitted(m)) continue;
      by[m] = (by[m] || 0) + sec;
    }
    for (const [proj, sec] of Object.entries(d.union_by_project || {})) {
      if (isOmitted(proj)) continue;
      const m = applyMerge(proj);
      if (isOmitted(m)) continue;
      // sum is an upper bound when sub-projects are merged
      byU[m] = (byU[m] || 0) + sec;
    }
    return {date: d.date, active_sec_union: d.active_sec_union || 0, by_project: by, union_by_project: byU};
  });
  return {sessions, daily: dailyByProj};
}

function getMergedProject(name) {
  const merged = {
    name,
    by_hour: new Array(24).fill(0),
    by_weekday: new Array(7).fill(0),
    by_skill: {},
    by_tool: {},
  };
  for (const p of DATA.projects) {
    if (applyMerge(p.name) !== name) continue;
    for (let i = 0; i < 24; i++) merged.by_hour[i] += (p.by_hour || [])[i] || 0;
    for (let i = 0; i < 7; i++) merged.by_weekday[i] += (p.by_weekday || [])[i] || 0;
    for (const [s, c] of Object.entries(p.by_skill || {})) {
      merged.by_skill[s] = (merged.by_skill[s] || 0) + c;
    }
    for (const [s, c] of Object.entries(p.by_tool || {})) {
      merged.by_tool[s] = (merged.by_tool[s] || 0) + c;
    }
  }
  return merged;
}

// Recombine only the selected dates into one row per session. All panels use
// these rows, so cards, project tables and model attribution share one window.
function sessionsInRange(sessions, from, to) {
  const map = new Map();
  function addMetric(target, key, value) {
    if (typeof value === 'number') target[key] = (target[key] || 0) + value;
    else if (Array.isArray(value)) {
      if (key === 'by_hour' || key === 'by_weekday' || key === 'by_hour_output' || key === 'by_hour_cost') {
        const old = target[key] || [];
        target[key] = value.map((v, i) => v + (old[i] || 0));
      } else target[key] = Array.from(new Set([...(target[key] || []), ...value]));
    } else if (value && typeof value === 'object') {
      if (!target[key]) target[key] = {};
      for (const [k, v] of Object.entries(value)) addMetric(target[key], k, v);
    }
  }
  for (const s of sessions) {
    const date = s.date || isoToDateKey(s.start);
    if (date < from || date > to) continue;
    const key = s.file || s.project + '\0' + s.session_id;
    let row = map.get(key);
    if (!row) {
      row = JSON.parse(JSON.stringify(s));
      delete row.date;
      map.set(key, row);
    } else {
      for (const [k, v] of Object.entries(s)) addMetric(row, k, v);
      if (s.start < row.start) row.start = s.start;
      if (s.end > row.end) row.end = s.end;
    }
  }
  return Array.from(map.values());
}

function aggregateProjects(sessions, from, to) {
  const map = new Map();
  for (const s of sessionsInRange(sessions, from, to)) {
    let p = map.get(s.project);
    if (!p) { p = {name: s.project, active_sec: 0, sessions: 0, messages: 0}; map.set(s.project, p); }
    p.active_sec += s.active_sec;
    p.sessions += 1;
    p.messages += s.messages;
  }
  return Array.from(map.values()).sort((a,b)=>b.active_sec-a.active_sec);
}

function renderProjectList(projInRange) {
  const list = document.getElementById('projects-list');
  clear(list);
  for (const p of projInRange) {
    const cb = el('input', {type:'checkbox'});
    cb.checked = state.projects.has(p.name);
    cb.addEventListener('change', (e) => {
      if (e.target.checked) state.projects.add(p.name); else state.projects.delete(p.name);
      // sticky-all tracks whether every visible row is checked
      state.allSelected = (state.projects.size === projInRange.length);
      render();
    });
    const row = el('label', null,
      cb,
      el('span', {style:'flex:1'}, p.name),
      el('span', {class:'muted'}, fmtH(p.active_sec) + 'h · ' + p.sessions + 'ses'),
    );
    list.appendChild(row);
  }
  if (projInRange.length === 0) {
    list.appendChild(el('div', {class:'muted', style:'padding:8px'}, 'No projects in range.'));
  }
}

function selectAll(yes) {
  state.projects.clear();
  for (const cb of document.querySelectorAll('#projects-list input[type=checkbox]')) {
    cb.checked = yes;
  }
  if (yes) {
    const merged = mergedSessions();
    for (const p of aggregateProjects(merged.sessions, state.from, state.to)) state.projects.add(p.name);
  }
  state.allSelected = yes;
  render();
}

function resetFilters() {
  state.mergeRules = [];
  state.omitRules = [];
  state.allSelected = true;
  state.expandedProject = null;
  renderMergeList();
  renderOmitList();
  // pick the preset that matches DATA.summary.default_window_days
  const w = DATA.summary.default_window_days || 0;
  let key = 'all';
  if (w === 7) key = '7d';
  else if (w === 30) key = '30d';
  else if (w === 90) key = '3m';
  else if (w === 180) key = '6m';
  else if (w === 365) key = '1y';
  applyPreset(key);
}

