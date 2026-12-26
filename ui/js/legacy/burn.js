// ---------- burn rate ----------
// Dollars come from session_days (scan-TZ hours); quota percentages from DATA.quota increments {t, pct, norm, gapped}.
// A gapped increment followed more than 2h of silence: it counts in totals but is never placed in time.

// [epoch s of the hour's start, dollars] for every hour that has cost
function costHours(rows) {
  const off = tzOffsetSec(), out = [];
  for (const r of rows) {
    const midnight = Date.parse(r.date + 'T00:00:00Z') / 1000 - off;
    (r.by_hour_cost || []).forEach((v, i) => { if (v) out.push([midnight + i * 3600, v]); });
  }
  return out;
}
const quotaSeries = (quota, window) => (quota && quota.series[window]) || [];

// Per bucket: dollars per hour and quota percent per hour (null = no sample to say anything with).
function burnBuckets(rows, quota, sizeH, fromDate, toDate, normalized, now = Infinity) {
  const off = tzOffsetSec(), size = sizeH * 3600;
  const first = Date.parse(fromDate + 'T00:00:00Z') / 1000 - off;
  const end = Math.min(Date.parse(toDate + 'T00:00:00Z') / 1000 - off + 86400, now);
  const out = [];
  for (let start = first; start < end; start += size) {
    out.push({start, costTotal: 0, h5: null, week: null, fable: null});
  }
  const bucketOf = t => (t >= first && t < end) ? out[Math.floor((t - first) / size)] : undefined;
  for (const [t, usd] of costHours(rows)) {
    const b = bucketOf(t);
    if (b) b.costTotal += usd;
  }
  for (const [key, window] of [['h5', '5h'], ['week', 'week'], ['fable', 'fable']]) {
    for (const i of quotaSeries(quota, window)) {
      const b = !i.gapped && bucketOf(i.t);
      if (b) b[key] = (b[key] || 0) + (normalized ? i.norm : i.pct);
    }
  }
  for (const b of out) {
    // the bucket still running has only its elapsed part; a floor keeps its first minutes from exploding
    const hours = Math.max(0.25, Math.min(size, now - b.start) / 3600);
    b.cost = b.costTotal / hours;
    for (const key of ['h5', 'week', 'fable']) if (b[key] !== null) b[key] /= hours;
  }
  return out;
}

// Totals of the last spanH hours against the spanH hours before them.
function burnChange(rows, quota, spanH, now, normalized) {
  const span = spanH * 3600, mid = now - span, start = mid - span;
  const change = (cur, prev) => ({now: cur, prev, pct: (cur !== null && prev) ? (cur / prev - 1) * 100 : null});
  const hours = costHours(rows);
  const cost = (a, b) => hours.reduce((sum, [t, usd]) => {
    const stop = Math.min(t + 3600, now);   // the hour in progress was all spent before now
    const overlap = Math.min(stop, b) - Math.max(t, a);
    return overlap > 0 ? sum + usd * overlap / (stop - t) : sum;
  }, 0);
  const pct = (window, a, b) => {
    const hit = quotaSeries(quota, window).filter(i => !i.gapped && i.t > a && i.t <= b);
    return hit.length ? hit.reduce((sum, i) => sum + (normalized ? i.norm : i.pct), 0) : null;
  };
  const of = window => change(pct(window, mid, now), pct(window, start, mid));
  return {cost: change(cost(mid, now), cost(start, mid)), h5: of('5h'), week: of('week'), fable: of('fable')};
}

const WEEK_SEC = 7 * 86400;
const WEEKS_SHOWN = 6;

// One curve per weekly window, hour by hour since it opened: `points` is everything burned (also what an extra reset
// wiped), `meter` is what the dashboard read.
function weekCurves(quota, now, normalized) {
  const windows = [];
  for (const i of quotaSeries(quota, 'week')) {
    const last = windows[windows.length - 1];
    if (last && Math.abs(i.reset - last.reset) <= 3600) last.items.push(i);
    else windows.push({reset: i.reset, items: [i]});
  }
  return windows.slice(-WEEKS_SHOWN).map(({reset, items}) => {
    const start = reset - WEEK_SEC;
    const hours = Math.max(0, Math.min(168, Math.floor((now - start) / 3600)));
    const points = [], meter = [];
    let burned = 0, level = 0, next = 0;
    for (let h = 0; h <= hours; h++) {
      for (; next < items.length && items[next].t <= start + h * 3600; next++) {
        burned += normalized ? items[next].norm : items[next].pct;
        level = items[next].level;
      }
      points.push({x: h, y: burned});
      meter.push({x: h, y: level});
    }
    return {start, reset, points, meter};
  });
}

// When the weekly meter reaches 100% if the last 24 hours' pace goes on. null: no reading for the running window.
function weekEta(quota, now) {
  const series = quotaSeries(quota, 'week');
  const last = series[series.length - 1];
  if (!last || last.reset <= now) return null;
  const rate = series.filter(i => !i.gapped && i.t > now - 86400 && i.t <= now)
    .reduce((sum, i) => sum + i.pct, 0) / 24;
  const {level, reset} = last;
  let eta = level >= 100 ? now : rate > 0 ? now + (100 - level) / rate * 3600 : null;
  if (eta !== null && eta >= reset) eta = null;
  return {level, rate, reset, eta, atReset: level + rate * (reset - now) / 3600};
}

// Everything burned since the last scheduled weekly reset, including what an extra reset wiped from the dashboard.
function weekTotal(quota, window, now, normalized) {
  const series = quotaSeries(quota, window);
  if (!series.length) return null;
  const scheduled = quota.resets.filter(r => r.kind === 'scheduled' && r.t <= now).map(r => r.t);
  const since = scheduled.length ? Math.max(...scheduled) : now - 7 * 86400;
  return series.filter(i => i.t >= since && i.t <= now)
    .reduce((sum, i) => sum + (normalized ? i.norm : i.pct), 0);
}

// What 100% of a window is worth in API-equivalent dollars, promo removed. `rows` must cover all projects.
function quotaValue(rows, quota, window) {
  if (quota && quota.costs_complete === false) return null;
  return windowEstimate(costHours(rows), coveredSeries(quota, window));
}

// The samples whose dollars can be in the report: --days / --from / --to cut the transcripts, not the quota.
function coveredSeries(quota, window) {
  const off = tzOffsetSec();
  const day = d => Date.parse(d + 'T00:00:00Z') / 1000 - off;
  const from = day(DATA.summary.earliest), to = day(DATA.summary.latest) + 86400;
  return quotaSeries(quota, window).filter(i => i.t >= from && i.t < to);
}

// One entry per week between scheduled resets: percent burned (promo removed) and the estimated size of a week.
function quotaWeeks(rows, quota) {
  const series = quotaSeries(quota, 'week');
  if (!series.length) return [];
  const cuts = quota.resets.filter(r => r.kind === 'scheduled').map(r => r.t).sort((a, b) => a - b);
  const hours = costHours(rows), covered = new Set(coveredSeries(quota, 'week')), weeks = [];
  let cut = 0, part = [];
  const flush = () => {
    if (!part.length) return;
    const e = quota.costs_complete === false ? null : windowEstimate(hours, part.filter(i => covered.has(i)));
    weeks.push({from: part[0].t, burned: part.reduce((sum, i) => sum + i.norm, 0), usd: e && e.usd});
    part = [];
  };
  for (const i of series) {
    if (cut < cuts.length && i.t >= cuts[cut]) {
      flush();
      while (cut < cuts.length && i.t >= cuts[cut]) cut++;
    }
    part.push(i);
  }
  flush();
  return weeks;
}

function windowEstimate(hours, increments) {
  const sampled = new Set();
  let pctSeen = 0;
  const off = tzOffsetSec();
  const hourOf = t => Math.floor((t + off) / 3600) * 3600 - off;
  for (const i of increments) {
    if (i.gapped) continue;
    sampled.add(hourOf(i.t));
    pctSeen += i.norm;
  }
  if (pctSeen < 50) return null;   // integer percentages: less than this is mostly rounding
  const usd = hours.reduce((sum, [t, v]) => sampled.has(t) ? sum + v : sum, 0);
  return {usd: 100 * usd / pctSeen, pctSeen};
}

// The visible slice of the burn chart, in epoch seconds; null shows everything.
let burnView = null;
let burnAxis = null;   // {first, end, size} of the buckets on screen, set by renderBurn

function panView(view, full, delta) {
  if (!view) return null;
  const span = view.to - view.from;
  const from = Math.min(Math.max(view.from + delta, full.from), full.to - span);
  return {from, to: from + span};
}

// factor < 1 zooms in; `anchor` keeps its place on screen
function zoomView(view, full, anchor, factor, minSpan) {
  const v = view || full, span = v.to - v.from;
  const next = Math.max(minSpan, span * factor);
  if (next >= full.to - full.from) return null;
  const from = anchor - (anchor - v.from) * next / span;
  return panView({from, to: from + next}, full, 0);
}

// moves the chart's x axis to burnView without rebuilding it
function applyBurnView() {
  const chart = charts['ch-burn'];
  if (!chart || !burnAxis) return;
  const {first, end, size} = burnAxis, x = chart.options.scales.x;
  const last = Math.max(0, Math.ceil((end - first) / size) - 1);
  const index = t => Math.min(last, Math.max(0, Math.round((t - first) / size)));
  if (burnView && (burnView.to <= first || burnView.from >= end)) burnView = null;
  x.min = burnView ? index(burnView.from) : undefined;
  x.max = burnView ? Math.max(index(burnView.from) + 1, index(burnView.to)) : undefined;
  chart.update('none');
  const from = burnView ? Math.max(first, burnView.from) : first;
  const to = burnView ? Math.min(end, burnView.to) : end;
  document.getElementById('burn-range').textContent = 'Showing ' + burnTime(from) + ' – ' + burnTime(to);
}

function initBurnGestures() {
  const canvas = document.getElementById('ch-burn');
  const full = () => ({from: burnAxis.first, to: burnAxis.end});
  const secondsPerPixel = () => {
    const v = burnView || full();
    return (v.to - v.from) / charts['ch-burn'].chartArea.width;
  };
  const zoom = (offsetX, factor) => {
    const v = burnView || full(), area = charts['ch-burn'].chartArea;
    const at = v.from + (v.to - v.from) * Math.min(1, Math.max(0, (offsetX - area.left) / area.width));
    burnView = zoomView(burnView, full(), at, factor, burnAxis.size * 6);
    applyBurnView();
  };
  canvas.addEventListener('wheel', e => {
    // a plain vertical scroll keeps scrolling the page
    if (e.ctrlKey || e.metaKey) zoom(e.offsetX, Math.exp(e.deltaY * 0.01));
    else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      burnView = panView(burnView, full(), e.deltaX * secondsPerPixel());
      applyBurnView();
    } else return;
    e.preventDefault();
  }, {passive: false});
  let dragX = null;
  canvas.addEventListener('pointerdown', e => { dragX = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', e => {
    if (dragX === null || !burnView) return;
    burnView = panView(burnView, full(), (dragX - e.clientX) * secondsPerPixel());
    dragX = e.clientX;
    applyBurnView();
  });
  for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { dragX = null; });
  canvas.addEventListener('dblclick', () => { burnView = null; applyBurnView(); });
}

const BURN_LINES = [
  {key: 'cost',  label: '$/h',       color: C_ACCENT,  axis: 'y'},
  {key: 'h5',    label: '5h %/h',    color: C_GOOD,    axis: 'y1'},
  {key: 'week',  label: 'Week %/h',  color: C_ACCENT2, axis: 'y1'},
  {key: 'fable', label: 'Fable %/h', color: '#ffb454', axis: 'y1'},
];
// the scheduled weekly reset divides one week from the next, so it is solid and bright; the others are dashed
const RESET_STYLES = {
  scheduled: {label: 'weekly reset', color: '#ff6b6b', width: 2, dash: []},
  extra:     {label: 'extra reset',  color: '#4dd0e1', width: 1.5, dash: [6, 4]},
  fable:     {label: 'Fable reset',  color: '#ffb454', width: 1, dash: [2, 3]},
  unknown: {label: 'week dropped', color: '#8b93a7', width: 1, dash: [1, 4]},
};

// epoch seconds -> "MM-DD HH:MM" in the scan TZ
const burnTime = t => new Date((t + tzOffsetSec()) * 1000).toISOString().slice(5, 16).replace('T', ' ');
// the moment the report was generated, or the end of its data when --to cut it earlier
function burnNow() {
  const off = tzOffsetSec();
  const generated = Date.parse(String(DATA.summary.generated_at).replace(' ', 'T') + 'Z') / 1000 - off;
  const dataEnd = Date.parse(DATA.summary.latest + 'T00:00:00Z') / 1000 - off + 86400;
  return Math.min(generated, dataEnd);
}

// reset markers and the promo band, drawn under the lines
const burnMarks = {
  id: 'burnMarks',
  beforeDatasetsDraw(chart, _args, o) {
    const {ctx, chartArea: a, scales: {x}} = chart;
    if (!o.starts || !o.starts.length) return;
    const size = o.size, first = o.starts[0], last = o.starts[o.starts.length - 1] + size;
    const px = t => x.getPixelForValue(Math.floor((t - first) / size));
    ctx.save();
    ctx.beginPath(); ctx.rect(a.left, a.top, a.right - a.left, a.bottom - a.top); ctx.clip();
    for (const p of o.promos) {
      if (p.to <= first || p.from >= last) continue;
      const left = px(Math.max(p.from, first)), right = px(Math.min(p.to, last) - 1);
      ctx.fillStyle = 'rgba(255,180,84,0.08)';
      ctx.fillRect(left, a.top, Math.max(1, right - left), a.bottom - a.top);
      ctx.fillStyle = C_TEXT;
      ctx.fillText(p.mult + 'x quota', Math.max(left, a.left) + 4, a.bottom - 6);
    }
    let row = 0;
    for (const r of o.resets) {
      const index = Math.floor((r.t - first) / size);
      if (r.t < first || r.t >= last || index < x.min || index > x.max) continue;
      const at = px(r.t), style = RESET_STYLES[r.kind] || RESET_STYLES.extra;
      ctx.strokeStyle = ctx.fillStyle = style.color;
      ctx.lineWidth = style.width;
      ctx.setLineDash(style.dash);
      ctx.beginPath(); ctx.moveTo(at, a.top); ctx.lineTo(at, a.bottom); ctx.stroke();
      const text = style.label + (r.kind === 'scheduled' ? ' ' + burnTime(r.t).slice(0, 5) : '');
      const fits = at + 3 + ctx.measureText(text).width <= a.right;
      ctx.textAlign = fits ? 'left' : 'right';
      ctx.fillText(text, fits ? at + 3 : at - 3, a.top + 10 + 12 * (row++ % 3));
    }
    ctx.restore();
  },
};

function burnCard(label, val, sub) {
  return el('div', {class: 'card'},
    el('div', {class: 'label'}, label), el('div', {class: 'val'}, val), el('div', {class: 'sub'}, sub));
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// epoch seconds -> "Tue 14:00" in the scan TZ
const dayTime = t => {
  const d = new Date((t + tzOffsetSec()) * 1000);
  return DAY_NAMES[d.getUTCDay()] + ' ' + d.toISOString().slice(11, 16);
};

function renderWeekCurves(quota, now, norm) {
  const weeks = weekCurves(quota, now, norm);
  document.getElementById('burn-week-box').style.display = weeks.length ? '' : 'none';
  if (!weeks.length) return;
  const newest = weeks[weeks.length - 1];
  const line = (label, data, color, width, dash) => ({
    label, data, borderColor: color, backgroundColor: color, borderWidth: width, borderDash: dash || [],
    pointRadius: 0, pointHoverRadius: 3});
  const sets = weeks.map((w, n) => {
    const current = w.reset > now, age = weeks.length - 1 - n;
    // this week bold red, last week purple, older ones fading grey
    const color = current ? '#ff6b6b' : n === weeks.length - (newest.reset > now ? 2 : 1) ? C_ACCENT2
      : 'rgba(170,180,200,' + Math.max(0.35, 0.95 - 0.15 * age) + ')';
    return line(current ? 'this week' : 'week of ' + burnTime(w.start).slice(0, 5), w.points,
      color, current ? 3.5 : color === C_ACCENT2 ? 2 : 1.2);
  });
  // after an extra reset the dashboard reads lower than what was burned: that reading is what hits the wall
  if (!norm && newest.reset > now && newest.points.some((p, i) => p.y - newest.meter[i].y > 1)) {
    sets.push(line('this week on the dashboard', newest.meter, '#ff6b6b', 1.5, [3, 3]));
  }
  sets.push(line(norm ? 'safe pace (normal week)' : 'safe pace',
    Array.from({length: 169}, (_, h) => ({x: h, y: 100 * h / 168})), C_GOOD, 1.5, [8, 5]));
  makeChart('ch-week', {
    type: 'line',
    data: {datasets: sets},
    options: {
      maintainAspectRatio: false,
      interaction: {mode: 'index', intersect: false},
      scales: {
        x: {type: 'linear', min: 0, max: 168, grid: {color: C_GRID},
            ticks: {color: C_TEXT, stepSize: 24, callback: h => dayTime(newest.start + h * 3600)}},
        y: {beginAtZero: true, suggestedMax: 100, grid: {color: C_GRID},
            ticks: {color: C_TEXT, callback: v => v + '%'}},
      },
      plugins: {
        legend: {labels: {color: C_TEXT}},
        tooltip: {callbacks: {
          title: items => dayTime(newest.start + items[0].parsed.x * 3600),
          label: item => item.dataset.label + ': ' + fmtNum(item.parsed.y, 0) + '%',
        }},
      },
    },
  });
}

function weekEtaCard(quota, now) {
  const e = weekEta(quota, now);
  if (!e) return burnCard('Week limit at last-24h pace', '—', 'no reading for this week yet');
  const value = e.eta === null ? 'not before reset' : e.level >= 100 ? 'reached' : dayTime(e.eta);
  return burnCard('Week limit at last-24h pace', value,
    'now ' + fmtNum(e.level, 0) + '% · ' + fmtNum(e.rate, 1) + '%/h · resets ' + dayTime(e.reset) +
    (e.eta === null ? ' at about ' + fmtNum(Math.min(100, e.atReset), 0) + '%' : ''));
}

function renderBurn() {
  const quota = DATA.quota || null;
  const all = DATA.session_days || [];
  const rows = mergedSessions().sessions.filter(s => state.projects.has(s.project));
  const norm = state.burnNorm, size = state.burnSize, now = burnNow();
  for (const b of document.querySelectorAll('button[data-size], button[data-norm]')) {
    const on = b.dataset.size ? Number(b.dataset.size) === size : (b.dataset.norm === '1') === norm;
    b.style.borderColor = on ? 'var(--accent)' : '';
    b.style.color = on ? 'var(--accent)' : '';
  }

  const buckets = burnBuckets(rows, quota, size, state.from, state.to, norm, now);
  const lines = BURN_LINES.filter(l => l.key === 'cost' || buckets.some(b => b[l.key] !== null));
  makeChart('ch-burn', {
    type: 'line',
    data: {
      labels: buckets.map(b => burnTime(b.start)),
      datasets: lines.map(l => {
        const data = buckets.map(b => b[l.key]);
        return {
          label: l.label, data, yAxisID: l.axis, borderColor: l.color, backgroundColor: l.color,
          borderWidth: 1.5, spanGaps: false, pointHoverRadius: 4,
          // a sample with no neighbour draws no line segment, so it needs a dot
          pointRadius: data.map((v, i) => v !== null && data[i - 1] == null && data[i + 1] == null ? 2 : 0),
        };
      }),
    },
    options: {
      maintainAspectRatio: false,
      interaction: {mode: 'index', intersect: false},
      scales: {
        x:  {ticks: {color: C_TEXT, maxTicksLimit: 12}, grid: {color: C_GRID}},
        y:  {beginAtZero: true, ticks: {color: C_TEXT, callback: v => '$' + v}, grid: {color: C_GRID}},
        y1: {beginAtZero: true, position: 'right', display: lines.length > 1,
             ticks: {color: C_TEXT, callback: v => v + '%'}, grid: {drawOnChartArea: false}},
      },
      plugins: {
        legend: {labels: {color: C_TEXT}},
        burnMarks: {starts: buckets.map(b => b.start), size: size * 3600,
                    resets: quota ? quota.resets : [], promos: quota ? quota.promos : []},
        tooltip: {callbacks: {
          title: items => {
            const b = buckets[items[0].dataIndex];
            return burnTime(b.start) + ' – ' + burnTime(b.start + size * 3600);
          },
          label: item => item.dataset.label + ': ' + (item.dataset.yAxisID === 'y' ? fmtUSD(item.raw) : fmtNum(item.raw, 1) + '%'),
          footer: items => 'spent in this slot: ' + fmtUSD(buckets[items[0].dataIndex].costTotal),
        }},
      },
    },
    plugins: [burnMarks],
  });
  const off = tzOffsetSec();
  const day = d => Date.parse(d + 'T00:00:00Z') / 1000 - off;
  burnAxis = {first: day(state.from), end: Math.min(day(state.to) + 86400, now), size: size * 3600};
  applyBurnView();

  const cards = document.getElementById('burn-cards');
  clear(cards);
  renderWeekCurves(quota, now, norm);
  if (quota) cards.appendChild(weekEtaCard(quota, now));
  const arrow = p => p === null ? '—' : (p >= 0 ? '▲ ' : '▼ ') + fmtNum(Math.abs(p), 0) + '%';
  const pctText = v => v === null ? '—' : fmtNum(v, 0) + '%';
  for (const [span, label] of [[24, 'Last 24h'], [168, 'Last 7d']]) {
    const c = burnChange(rows, quota, span, now, norm);
    cards.appendChild(burnCard(label + ' vs before', arrow(c.cost.pct),
      fmtUSD(c.cost.now) + ' (was ' + fmtUSD(c.cost.prev) + ')' +
      (quota ? ' · week quota ' + arrow(c.week.pct) : '')));
  }
  if (quota) {
    for (const [window, label] of [['week', 'Burned this week'], ['fable', 'Fable this week']]) {
      const total = weekTotal(quota, window, now, norm);
      if (total !== null) cards.appendChild(burnCard(label, pctText(total), 'includes what resets erased'));
    }
    for (const [window, label] of [['week', 'Full week ≈'], ['5h', 'Full 5h window ≈']]) {
      const v = quotaValue(all, quota, window);
      if (v) cards.appendChild(burnCard(label, '$' + fmtNum(v.usd, 0), 'estimate, promo removed, over the report’s date range'));
    }
  }

  const table = document.getElementById('burn-weeks');
  clear(table);
  const weeks = quotaWeeks(all, quota).slice().reverse();
  if (weeks.length) {
    table.appendChild(el('tr', null, el('th', null, 'Week from'),
      el('th', {class: 'num'}, 'Burned (normal quota)'), el('th', {class: 'num'}, 'Full week ≈')));
    for (const w of weeks) {
      table.appendChild(el('tr', null, el('td', null, burnTime(w.from)),
        el('td', {class: 'num'}, pctText(w.burned)),
        el('td', {class: 'num'}, w.usd ? '$' + fmtNum(w.usd, 0) : '—')));
    }
  }

  const notes = [];
  if (!quota) notes.push('No quota data in this report (--no-quota or --anonymize): dollars only.');
  else {
    if (!Object.keys(quota.series).length) notes.push('No quota samples found: dollars only. ' + quota.notes.join('; '));
    else notes.push('Gaps mean no quota sample was recorded. Estimates use only this machine’s transcripts, so usage elsewhere on the account makes them too low.');
    if (quota.costs_complete === false) notes.push('No window estimate: this report was made with --project, so some spending is missing.');
    if (rows.length !== all.length) notes.push('Dollars follow the project filter; quota percentages are account-wide.');
  }
  document.getElementById('burn-note').textContent = notes.join(' ');
}

function renderDaily(f) {
  makeChart('ch-daily', {
    data:{
      labels: f.daily.map(d=>d.date),
      datasets:[
        {type:'bar', label:'Sum (attribution)', data: f.daily.map(d=>d.active_sec/3600), backgroundColor:C_ACCENT, order:2},
        {type:'line', label:'Union (wall-clock, all projects)', data: f.daily.map(d=>d.active_sec_union/3600), borderColor:C_ACCENT2, backgroundColor:C_ACCENT2, pointRadius:2, tension:0.2, order:1},
      ]
    },
    options: gridOpts(),
  });
}

// What the by-hour chart can plot. Each reads a per-session 24-slot array (summed over the filtered sessions)
// and scales it for display; output/cost are bucketed by the hour of the (deduplicated) response event.
const HOUR_METRICS = {
  active: {key:'by_hour',        label:'Active hours (filtered)',       scale: v => v/3600},
  output: {key:'by_hour_output', label:'Output tokens (filtered)',      scale: v => v},
  cost:   {key:'by_hour_cost',   label:'Est. cost, USD (filtered)',     scale: v => v},
};
function renderHour(f) {
  const m = HOUR_METRICS[state.hourMetric] || HOUR_METRICS.active;
  const hours = new Array(24).fill(0);
  for (const s of f.sessions_list) {
    const arr = s[m.key] || [];
    for (let i = 0; i < 24; i++) hours[i] += (arr[i] || 0);
  }
  makeChart('ch-hour', {
    type:'bar',
    data:{
      labels: hours.map((_, i) => String(i).padStart(2,'0')),
      datasets:[{label:m.label, data: hours.map(m.scale), backgroundColor:C_ACCENT2}]
    },
    options: gridOpts(),
  });
}

const WEEKDAY_NAMES = ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
function renderWeekday(f) {
  const days = new Array(7).fill(0);
  for (const s of f.sessions_list) {
    const arr = s.by_weekday || [];
    for (let i = 0; i < 7; i++) days[i] += (arr[i] || 0);
  }
  makeChart('ch-weekday', {
    type:'bar',
    data:{
      labels: WEEKDAY_NAMES,
      datasets:[{label:'Active hours (filtered)', data: days.map(s => s/3600), backgroundColor:C_GOOD}]
    },
    options: gridOpts(),
  });
}

function renderProjects(f) {
  const map = {};
  for (const s of f.sessions_list) {
    map[s.project] = (map[s.project] || 0) + s.active_sec;
  }
  const arr = Object.entries(map).sort((a,b)=>b[1]-a[1]).slice(0,15);
  makeChart('ch-projects', {
    type:'bar',
    data:{
      labels: arr.map(x=>x[0]),
      datasets:[{label:'Active hours', data: arr.map(x=>x[1]/3600), backgroundColor:C_ACCENT}]
    },
    options: {...gridOpts(), indexAxis:'y'},
  });
}

function fillTable(tbodySel, rows, cellFns) {
  const tbody = document.querySelector(tbodySel);
  clear(tbody);
  for (const r of rows) {
    const tr = document.createElement('tr');
    for (const fn of cellFns) {
      const td = document.createElement('td');
      const v = fn(r);
      if (v && v.nodeType) { td.appendChild(v); }
      else if (Array.isArray(v)) { td.className = v[1] || ''; td.textContent = v[0] == null ? '' : String(v[0]); }
      else { td.textContent = v == null ? '' : String(v); }
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
}

function renderModel(f) {
  const map = new Map();
  for (const s of f.sessions_list) {
    for (const [name, attr] of Object.entries(s.by_model || {})) {
      let m = map.get(name);
      if (!m) { m = {name, messages:0, tokens:0, cost:0}; map.set(name, m); }
      m.messages += attr.messages || 0;
      m.tokens   += totalTokens(attr.tokens);
      m.cost     += attr.cost_usd || 0;
    }
  }
  const rows = Array.from(map.values()).sort((a,b) => b.tokens - a.tokens);
  fillTable('#t-model tbody', rows, [
    m => m.name,
    m => [fmtInt(m.messages), 'num'],
    m => [fmtTok(m.tokens), 'num'],
    m => [fmtUSD(m.cost), 'num'],
  ]);
}

function renderSkill(f) {
  const counts = {};
  for (const s of f.sessions_list) {
    for (const [skill, n] of Object.entries(s.by_skill || {})) {
      counts[skill] = (counts[skill] || 0) + n;
    }
  }
  const rows = Object.entries(counts)
    .map(([name, messages]) => ({name, messages}))
    .sort((a, b) => b.messages - a.messages)
    .slice(0, 20);
  fillTable('#t-skill tbody', rows, [
    s => s.name,
    s => [fmtInt(s.messages), 'num'],
  ]);
}

