// ---------- render ----------
function render() {
  const f = computeFiltered();
  renderCards(f);
  renderBurn();
  renderDaily(f);
  renderHour(f);
  renderWeekday(f);
  renderProjects(f);
  renderProjectsTable(f);
  renderModel(f);
  renderSkill(f);
  renderTool(f);
  renderMcp(f);
  renderContent(f);
  renderStop(f);
  renderBranch(f);
  renderSessionLog(f);
  if (state.view === 'runs') renderRuns();
  saveState();
}

function renderSessionLog(f) {
  // build header
  const thead = document.getElementById('t-sessions-head');
  if (!thead) return;
  clear(thead);
  const activeCols = SES_COLS.filter(c => state.sesCols.has(c.key));
  for (const c of activeCols) {
    const th = document.createElement('th');
    th.textContent = c.label;
    if (c.num) th.className = 'num';
    if (c.sort) {
      th.setAttribute('data-ses-sort', c.sort);
      th.style.cursor = 'pointer';
      th.addEventListener('click', () => {
        if (state.sesSort.key === c.sort) state.sesSort.dir *= -1;
        else { state.sesSort.key = c.sort; state.sesSort.dir = (c.num) ? -1 : 1; }
        render();
      });
      if (state.sesSort.key === c.sort) {
        th.textContent = c.label + (state.sesSort.dir > 0 ? ' ↑' : ' ↓');
      }
    }
    thead.appendChild(th);
  }

  // filter + sort
  const q = state.sesFilter.trim().toLowerCase();
  let rows = f.sessions_list.filter(s => {
    if (!q) return true;
    return (s.title || '').toLowerCase().includes(q)
        || (s.project || '').toLowerCase().includes(q)
        || (s.session_id || '').toLowerCase().includes(q);
  });
  const sortKey = state.sesSort.key, dir = state.sesSort.dir;
  rows.sort((a, b) => {
    let av = a[sortKey], bv = b[sortKey];
    if (sortKey === 'tokens') { av = totalTokens(a.tokens); bv = totalTokens(b.tokens); }
    if (sortKey === 'title')  { av = a.title || a.session_id; bv = b.title || b.session_id; }
    if (typeof av === 'string') return av.localeCompare(bv) * dir;
    return ((av || 0) - (bv || 0)) * dir;
  });
  const totalMatched = rows.length;
  const limit = state.sesLimit;
  const shown = rows.slice(0, limit);

  // body
  const cellFns = activeCols.map(c => s => {
    const v = c.render(s);
    if (v && v.nodeType) return v;
    return c.num ? [v, 'num'] : v;
  });
  fillTable('#t-sessions tbody', shown, cellFns);

  // summary line
  const sum = document.getElementById('ses-summary');
  if (sum) {
    sum.textContent = totalMatched === 0
      ? `No sessions match "${state.sesFilter}"`
      : `Showing ${fmtInt(shown.length)} of ${fmtInt(totalMatched)} matching sessions (filtered total ${fmtInt(f.sessions_list.length)}).`;
  }
}

function renderSessionLogToggles() {
  const wrap = document.getElementById('ses-col-toggles');
  if (!wrap) return;
  clear(wrap);
  for (const c of SES_COLS) {
    const cb = el('input', {type:'checkbox'});
    cb.checked = state.sesCols.has(c.key);
    cb.addEventListener('change', e => {
      if (e.target.checked) state.sesCols.add(c.key);
      else state.sesCols.delete(c.key);
      render();
    });
    const lbl = el('label', {class:'col-toggle'}, cb, document.createTextNode(' '+c.label));
    wrap.appendChild(lbl);
  }
}

function aggCounts(f, field) {
  const counts = {};
  for (const s of f.sessions_list) {
    const m = s[field];
    if (!m) continue;
    for (const [k, n] of Object.entries(m)) counts[k] = (counts[k] || 0) + n;
  }
  return counts;
}

function renderTool(f) {
  const counts = aggCounts(f, 'by_tool');
  const rows = Object.entries(counts)
    .map(([name, count]) => ({name, count}))
    .sort((a, b) => b.count - a.count)
    .slice(0, 25);
  fillTable('#t-tool tbody', rows, [
    t => t.name,
    t => [fmtInt(t.count), 'num'],
  ]);
}

function renderMcp(f) {
  const counts = aggCounts(f, 'by_mcp_server');
  const rows = Object.entries(counts)
    .map(([name, count]) => ({name, count}))
    .sort((a, b) => b.count - a.count);
  fillTable('#t-mcp tbody', rows, [
    m => m.name,
    m => [fmtInt(m.count), 'num'],
  ]);
}

function renderContent(f) {
  const counts = aggCounts(f, 'by_content_type');
  const rows = Object.entries(counts)
    .map(([name, count]) => ({name, count}))
    .sort((a, b) => b.count - a.count);
  const total = rows.reduce((s,c) => s+c.count, 0) || 1;
  fillTable('#t-content tbody', rows, [
    c => c.name,
    c => [fmtInt(c.count), 'num'],
    c => [(c.count/total*100).toFixed(1)+'%', 'num'],
  ]);
}

function renderStop(f) {
  const counts = aggCounts(f, 'by_stop_reason');
  const rows = Object.entries(counts)
    .map(([name, count]) => ({name, count}))
    .sort((a, b) => b.count - a.count);
  const total = rows.reduce((s,c) => s+c.count, 0) || 1;
  fillTable('#t-stop tbody', rows, [
    c => c.name,
    c => [fmtInt(c.count), 'num'],
    c => [(c.count/total*100).toFixed(1)+'%', 'num'],
  ]);
}

function renderBranch(f) {
  const map = new Map();
  for (const s of f.sessions_list) {
    for (const [name, attr] of Object.entries(s.by_branch || {})) {
      let b = map.get(name);
      if (!b) { b = {name, active_sec:0, sessions:0, messages:0, tokens_total:0, cost:0}; map.set(name, b); }
      b.active_sec += attr.active_sec || 0;
      b.messages   += attr.messages   || 0;
      b.tokens_total += totalTokens(attr.tokens);
      b.cost       += attr.cost_usd   || 0;
      b.sessions   += 1;
    }
  }
  const rows = Array.from(map.values()).sort((a,b) => b.active_sec - a.active_sec).slice(0, 25);
  fillTable('#t-branch tbody', rows, [
    b => b.name,
    b => [fmtHMS(b.active_sec), 'num'],
    b => [fmtInt(b.sessions), 'num'],
    b => [fmtInt(b.messages), 'num'],
    b => [fmtTok(b.tokens_total), 'num'],
    b => [fmtUSD(b.cost), 'num'],
  ]);
}

function renderProjectsTable(f) {
  // aggregate sessions_list by project
  const map = new Map();
  let grand = 0;
  for (const s of f.sessions_list) {
    let p = map.get(s.project);
    if (!p) {
      p = {
        name: s.project,
        active_sec: 0, union_sec: 0, total_sec: 0, sessions: 0, messages: 0,
        tokens_total: 0, cost: 0,
        first: s.start, last: s.end,
        models: new Set(),
        days_set: new Set(),
      };
      map.set(s.project, p);
    }
    p.active_sec += s.active_sec;
    p.total_sec += s.total_sec;
    p.sessions += 1;
    p.messages += s.messages;
    p.tokens_total += totalTokens(s.tokens);
    p.cost += s.cost_usd;
    if (s.start < p.first) p.first = s.start;
    if (s.end > p.last) p.last = s.end;
    for (const m of (s.models || [])) p.models.add(m);
    grand += s.active_sec;
  }
  // count distinct active days per project from merged daily (incl. weekday-only sums + union)
  const merged = mergedSessions();
  for (const p of map.values()) {
    p.weekday_active_sec = 0;
    p.weekdays_set = new Set();
  }
  for (const d of merged.daily) {
    if (d.date < state.from || d.date > state.to) continue;
    const dow = new Date(d.date + 'T00:00:00Z').getUTCDay(); // 0=Sun..6=Sat
    const isWeekday = dow >= 1 && dow <= 5;
    for (const [proj, sec] of Object.entries(d.by_project)) {
      if (sec > 0 && state.projects.has(proj)) {
        const p = map.get(proj);
        if (p) {
          p.days_set.add(d.date);
          if (isWeekday) {
            p.weekdays_set.add(d.date);
            p.weekday_active_sec += sec;
          }
        }
      }
    }
    // per-project union: sum per-day unions (upper bound when sub-projects merged)
    for (const [proj, sec] of Object.entries(d.union_by_project || {})) {
      if (sec > 0 && state.projects.has(proj)) {
        const p = map.get(proj);
        if (p) p.union_sec += sec;
      }
    }
  }
  // total Mon–Fri days in filter window (regardless of activity)
  const totalWeekdaysInRange = countWeekdaysInRange(state.from, state.to);
  state._totalWeekdaysInRange = totalWeekdaysInRange;
  const today = DATA.summary.latest;
  const rows = Array.from(map.values()).map(p => {
    const days_active = p.days_set.size;
    const weekdays_active = p.weekdays_set.size;
    const first = p.first ? p.first.slice(0,10) : null;
    const last = p.last ? p.last.slice(0,10) : null;
    const span_days = (first && last) ? Math.max(1, Math.round((new Date(last+'T00:00:00Z') - new Date(first+'T00:00:00Z'))/86400000) + 1) : 0;
    const span_weekdays = (first && last) ? countWeekdaysInRange(first, last) : 0;
    const span_to_now_days = (first && today) ? Math.max(1, Math.round((new Date(today+'T00:00:00Z') - new Date(first+'T00:00:00Z'))/86400000) + 1) : 0;
    const span_to_now_weekdays = (first && today) ? countWeekdaysInRange(first, today) : 0;
    const row = {
      ...p,
      ratio: p.total_sec > 0 ? p.active_sec / p.total_sec * 100 : 0,
      share: grand > 0 ? p.active_sec / grand * 100 : 0,
      days_active,
      weekdays_active,
      sessions_per_day: days_active > 0 ? p.sessions / days_active : 0,
      span_days, span_weekdays, span_to_now_days, span_to_now_weekdays,
      parallelism: p.union_sec > 0 ? p.active_sec / p.union_sec : 0,
      models_arr: Array.from(p.models),
    };
    // dynamic Avg based on selected basis
    const basis = AVG_BASIS[state.avgBasis] || AVG_BASIS.active_days;
    const n = basis.numer(row);
    const d = basis.denom(row);
    row.avg_per_day = d > 0 ? n / d : 0;
    return row;
  });
  const k = state.projSort.key, dir = state.projSort.dir;
  rows.sort((a, b) => {
    const av = a[k], bv = b[k];
    if (typeof av === 'string') return av.localeCompare(bv) * dir;
    return (av - bv) * dir;
  });

  // build header dynamically based on visible columns
  const thead = document.getElementById('t-projects-head');
  clear(thead);
  const activeCols = PROJ_COLS.filter(c => state.projCols.has(c.key));
  for (const c of activeCols) {
    const th = document.createElement('th');
    // label wrapped in span so overflow:hidden lives on .th-label, not on th
    // (th must allow tooltip pseudo-element to overflow)
    const lblSpan = document.createElement('span');
    lblSpan.className = 'th-label';
    lblSpan.textContent = c.label;
    th.appendChild(lblSpan);
    if (c.num) th.className = 'num';
    if (c.sort) th.setAttribute('data-sort', c.sort);
    if (c.hint) th.setAttribute('data-hint', c.hint);
    if (state.projColWidths && state.projColWidths[c.key]) {
      th.style.width = state.projColWidths[c.key] + 'px';
    }
    const resizer = document.createElement('div');
    resizer.className = 'col-resizer';
    resizer.addEventListener('mousedown', (ev) => startResize(ev, th, c.key));
    resizer.addEventListener('click', (ev) => { ev.stopPropagation(); });
    th.appendChild(resizer);
    thead.appendChild(th);
  }
  attachSortHandlers();

  // body — clickable rows with drilldown expansion
  const tbody = document.querySelector('#t-projects tbody');
  clear(tbody);
  for (const p of rows) {
    const tr = document.createElement('tr');
    tr.style.cursor = 'pointer';
    tr.addEventListener('click', () => {
      state.expandedProject = state.expandedProject === p.name ? null : p.name;
      render();
    });
    if (state.expandedProject === p.name) tr.style.background = 'var(--panel2)';
    for (const c of activeCols) {
      const td = document.createElement('td');
      const v = c.render(p);
      if (v && v.nodeType) td.appendChild(v);
      else if (c.num) { td.className = 'num'; td.textContent = v == null ? '' : String(v); }
      else td.textContent = v == null ? '' : String(v);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);

    if (state.expandedProject === p.name) {
      const detailTr = document.createElement('tr');
      const detailTd = document.createElement('td');
      detailTd.colSpan = activeCols.length;
      detailTd.style.padding = '12px';
      detailTd.style.background = 'var(--panel2)';
      detailTd.appendChild(buildProjectDrilldown(p, f));
      detailTr.appendChild(detailTd);
      tbody.appendChild(detailTr);
      // create charts AFTER canvases are in DOM
      const mp = getMergedProject(p.name);
      makeChart('ch-drill-hour', {
        type:'bar',
        data:{
          labels: Array.from({length:24}, (_,i)=>String(i).padStart(2,'0')),
          datasets:[{label:'Active hours', data: mp.by_hour.map(s=>s/3600), backgroundColor:C_ACCENT}]
        },
        options: gridOpts(),
      });
      makeChart('ch-drill-weekday', {
        type:'bar',
        data:{
          labels: ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],
          datasets:[{label:'Active hours', data: mp.by_weekday.map(s=>s/3600), backgroundColor:C_GOOD}]
        },
        options: gridOpts(),
      });
    }
  }
}

function buildProjectDrilldown(p, f) {
  const wrap = el('div');
  const title = el('h2', {style:'margin:0 0 12px;color:var(--accent);font-size:14px;font-weight:600;text-transform:none;letter-spacing:0'}, p.name);
  wrap.appendChild(title);

  // summary stats line
  const stats = el('div', {style:'color:var(--muted);font-size:12px;margin-bottom:12px'},
    'Active: ' + fmtHMS(p.active_sec) +
    ' · Union: ' + fmtHMS(p.union_sec || 0) +
    ' · Parallel: ' + (p.parallelism ? p.parallelism.toFixed(2)+'×' : '—') +
    ' · Sessions: ' + fmtInt(p.sessions) +
    ' · Cost: ' + fmtUSD(p.cost)
  );
  wrap.appendChild(stats);

  // two charts side by side
  const grid = el('div', {class:'grid-2'},
    el('div', {class:'panel'},
      el('h2', null, 'By hour of day (scan TZ)'),
      el('div', {class:'chart-wrap'}, el('canvas', {id:'ch-drill-hour'}))
    ),
    el('div', {class:'panel'},
      el('h2', null, 'By weekday'),
      el('div', {class:'chart-wrap'}, el('canvas', {id:'ch-drill-weekday'}))
    ),
  );
  wrap.appendChild(grid);

  const mp = getMergedProject(p.name);

  // skills + tools side by side
  const skillsArr = Object.entries(mp.by_skill).sort((a,b)=>b[1]-a[1]).slice(0,15);
  const toolsArr = Object.entries(mp.by_tool).sort((a,b)=>b[1]-a[1]).slice(0,15);
  if (skillsArr.length > 0 || toolsArr.length > 0) {
    const twoCol = el('div', {class:'grid-2', style:'margin-top:12px'});

    if (skillsArr.length > 0) {
      const skillPanel = el('div', {class:'panel'});
      skillPanel.appendChild(el('h2', null, 'Top skills (this project)'));
      const skTable = el('table');
      skTable.appendChild(el('thead', null, el('tr', null,
        el('th', null, 'Skill'),
        el('th', {class:'num'}, 'Msgs')
      )));
      const skBody = el('tbody');
      for (const [s, c] of skillsArr) {
        skBody.appendChild(el('tr', null, el('td', null, s), el('td', {class:'num'}, fmtInt(c))));
      }
      skTable.appendChild(skBody);
      skillPanel.appendChild(skTable);
      twoCol.appendChild(skillPanel);
    }

    if (toolsArr.length > 0) {
      const toolPanel = el('div', {class:'panel'});
      toolPanel.appendChild(el('h2', null, 'Top tools (this project)'));
      const tTable = el('table');
      tTable.appendChild(el('thead', null, el('tr', null,
        el('th', null, 'Tool'),
        el('th', {class:'num'}, 'Uses')
      )));
      const tBody = el('tbody');
      for (const [s, c] of toolsArr) {
        tBody.appendChild(el('tr', null, el('td', null, s), el('td', {class:'num'}, fmtInt(c))));
      }
      tTable.appendChild(tBody);
      toolPanel.appendChild(tTable);
      twoCol.appendChild(toolPanel);
    }

    wrap.appendChild(twoCol);
  }

  // sessions for this project (in filter)
  const projSessions = f.sessions_list.filter(s => s.project === p.name);
  const sessPanel = el('div', {class:'panel', style:'margin-top:12px'});
  sessPanel.appendChild(el('h2', null, 'Sessions (' + fmtInt(projSessions.length) + ', filtered)'));
  const scroll = el('div', {style:'overflow:auto;max-height:300px'});
  const sTable = el('table');
  sTable.appendChild(el('thead', null, el('tr', null,
    el('th', null, 'Start'),
    el('th', null, 'Title'),
    el('th', {class:'num'}, 'Active'),
    el('th', {class:'num'}, 'Total'),
    el('th', {class:'num'}, 'Msgs'),
    el('th', {class:'num'}, 'Tokens'),
    el('th', {class:'num'}, 'Cost'),
    el('th', null, 'Models'),
  )));
  const sBody = el('tbody');
  for (const s of projSessions.slice(0,200)) {
    const tags = el('span');
    for (const m of (s.models||[])) {
      tags.appendChild(el('span', {class:'tag'}, m));
    }
    const titleCell = el('td', null, s.title || el('span', {class:'muted'}, s.session_id.slice(0,8)));
    sBody.appendChild(el('tr', null,
      el('td', null, fmtTime(s.start)),
      titleCell,
      el('td', {class:'num'}, fmtHMS(s.active_sec)),
      el('td', {class:'num'}, fmtHMS(s.total_sec)),
      el('td', {class:'num'}, fmtInt(s.messages)),
      el('td', {class:'num'}, fmtTok(totalTokens(s.tokens))),
      el('td', {class:'num'}, fmtUSD(s.cost_usd)),
      el('td', null, tags),
    ));
  }
  if (projSessions.length > 200) {
    sBody.appendChild(el('tr', null,
      el('td', {colspan:'8', class:'muted', style:'text-align:center'},
        '… ' + (projSessions.length-200) + ' more rows hidden')
    ));
  }
  sTable.appendChild(sBody);
  scroll.appendChild(sTable);
  sessPanel.appendChild(scroll);
  wrap.appendChild(sessPanel);

  return wrap;
}

function renderColumnToggles() {
  const wrap = document.getElementById('proj-col-toggles');
  clear(wrap);
  for (const c of PROJ_COLS) {
    const cb = el('input', {type:'checkbox'});
    cb.checked = state.projCols.has(c.key);
    cb.addEventListener('change', e => {
      if (e.target.checked) state.projCols.add(c.key);
      else state.projCols.delete(c.key);
      render();
    });
    const lbl = el('label', {class:'col-toggle'}, cb, document.createTextNode(' '+c.label));
    if (c.hint) lbl.setAttribute('data-hint', c.hint);
    wrap.appendChild(lbl);
  }
}

function attachSortHandlers() {
  document.querySelectorAll('#t-projects thead th[data-sort]').forEach(th => {
    th.style.cursor = 'pointer';
    th.addEventListener('click', () => {
      const k = th.getAttribute('data-sort');
      if (state.projSort.key === k) state.projSort.dir *= -1;
      else { state.projSort.key = k; state.projSort.dir = (k === 'name' || k === 'first' || k === 'last') ? 1 : -1; }
      render();
    });
  });
}

function renderCards(f) {
  const tot = totalTokens(f.tokens);
  const cacheDenom = Math.max(1, (f.tokens.cache_read + f.tokens.cache_create_5m + f.tokens.cache_create_1h + f.tokens.input));
  const cacheHit = f.tokens.cache_read / cacheDenom;
  const avgH = f.active / 3600 / f.days;
  const unionSec = f.union || 0;
  const parallelism = unionSec > 0 ? f.active / unionSec : 0;
  const overlapPct = f.active > 0 ? (1 - unionSec / f.active) * 100 : 0;
  const cards = [
    ['Active (sum)', fmtH(f.active)+' h', 'parallel sessions double-counted'],
    ['Active (union)', fmtH(unionSec)+' h', 'wall-clock, real attention'],
    ['Parallelism', parallelism.toFixed(2)+'×', overlapPct.toFixed(0)+'% of sum is overlap'],
    ['Avg / day', avgH.toFixed(2)+' h', f.days+' days'],
    ['Sessions', f.sessions.toLocaleString(), f.messages.toLocaleString()+' msgs'],
    ['Tokens', fmtTok(tot), 'in '+fmtTok(f.tokens.input)+' · out '+fmtTok(f.tokens.output)],
    ['Cache hit', (cacheHit*100).toFixed(1)+'%', 'read '+fmtTok(f.tokens.cache_read)],
    ['API cost (est.)', fmtUSD(f.cost), '~'+fmtUSD(f.cost/Math.max(1,f.days))+' / day'],
  ];
  const c = document.getElementById('summary-cards');
  clear(c);
  for (const [label, val, sub] of cards) {
    c.appendChild(el('div', {class:'card'},
      el('div', {class:'label'}, label),
      el('div', {class:'val'}, val),
      el('div', {class:'sub'}, sub),
    ));
  }
}

function makeChart(id, cfg) {
  if (charts[id]) charts[id].destroy();
  charts[id] = new Chart(document.getElementById(id), cfg);
}

const C_ACCENT = '#7c9eff', C_ACCENT2 = '#a978ff', C_GOOD = '#5dd39e';
const C_GRID = '#242a37', C_TEXT = '#8a93a6';

function gridOpts() {
  return {
    scales: {
      x: {ticks:{color:C_TEXT}, grid:{color:C_GRID, drawBorder:false}},
      y: {ticks:{color:C_TEXT}, grid:{color:C_GRID, drawBorder:false}, beginAtZero:true},
    },
    plugins:{legend:{labels:{color:C_TEXT}}},
    maintainAspectRatio:false,
  };
}

