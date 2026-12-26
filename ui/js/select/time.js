// Everything that is summed over time. Pure: data and a filter in, numbers out.
(() => {
  const CC = globalThis.CC;
  const D = CC.date;
  const BUCKETS = { '1h': 3600, '3h': 10800, '1d': 86400, '1w': 604800 };
  const HOURLY = ['by_hour', 'by_hour_cost', 'by_hour_output', 'by_hour_tokens'];

  // Keep only what happened before `minute`; counts that carry no time of day become null.
  function cutRow(row, minute) {
    const share = h => Math.min(1, Math.max(0, (minute - h * 60) / 60));
    const out = { ...row, messages: null, replies: null };
    for (const key of HOURLY) if (row[key]) out[key] = row[key].map((v, h) => v * share(h));
    const sum = key => (out[key] || []).reduce((a, b) => a + b, 0);
    const whole = (row.by_hour_tokens || []).reduce((a, b) => a + b, 0);
    const kept = whole ? sum('by_hour_tokens') / whole : 0;
    out.active_sec = sum('by_hour');
    out.cost_usd = sum('by_hour_cost');
    out.unattributed_usd = 0;
    out.tokens = Object.fromEntries(Object.entries(row.tokens).map(([k, v]) => [k, v * kept]));
    return out;
  }

  // The session-day rows inside the filter, under their merged project names.
  function rows(data, F) {
    const out = [];
    for (const row of data.session_days || []) {
      if (row.date < F.from || row.date > F.to || !F.has(row.project)) continue;
      const cut = F.cut && row.date === F.cut.date;
      out.push({ ...(cut ? cutRow(row, F.cut.minute) : row), project: F.name(row.project) });
    }
    return out;
  }

  function mergeIntervals(list) {
    const out = [];
    for (const [a, b] of list.slice().sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
      const last = out[out.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
    }
    return out;
  }

  // Interval records inside the filter, clipped at the cut: [{date, project, kind, intervals}].
  function within(list, F) {
    const out = [];
    for (const r of list || []) {
      if (r.date < F.from || r.date > F.to || !F.has(r.project)) continue;
      let intervals = r.intervals;
      if (F.cut && r.date === F.cut.date) {
        intervals = intervals.filter(([a]) => a < F.cut.minute).map(([a, b]) => [a, Math.min(b, F.cut.minute)]);
      }
      out.push({ ...r, project: F.name(r.project), intervals });
    }
    return out;
  }

  // date -> merged minute intervals across the selected projects
  function union(data, F) {
    const byDate = new Map();
    for (const r of within(data.activity, F)) {
      if (!byDate.has(r.date)) byDate.set(r.date, []);
      byDate.get(r.date).push(...r.intervals);
    }
    for (const [date, list] of byDate) byDate.set(date, mergeIntervals(list));
    return byDate;
  }

  const length = intervals => intervals.reduce((sum, [a, b]) => sum + (b - a) * 60, 0);

  // Add an interval's seconds to the 24 hourly slots of its day.
  function spread(slots, base, [a, b]) {
    for (let h = Math.floor(a / 60); h * 60 < b; h++) {
      slots[base + h] += (Math.min(b, (h + 1) * 60) - Math.max(a, h * 60)) * 60;
    }
  }

  const landed = (data, F) => (data.landed_daily || [])
    .filter(r => r.date >= F.from && r.date <= F.to && F.has(r.project));

  // One value per hour of the range for the hourly metrics.
  function hourly(data, F, metric, list) {
    const slots = new Array(F.days * 24).fill(0);
    const base = date => (D.day(date) - D.day(F.from)) * 24;
    const column = { cost: 'by_hour_cost', tokens: 'by_hour_tokens', sum: 'by_hour' }[metric];
    if (column) {
      for (const row of list || rows(data, F)) (row[column] || []).forEach((v, h) => { slots[base(row.date) + h] += v; });
    } else if (metric === 'union') {
      for (const [date, intervals] of union(data, F)) intervals.forEach(i => spread(slots, base(date), i));
    } else {
      const kind = metric === 'agentMain' ? 'main' : 'sub';
      for (const r of within(data.agent_activity, F)) {
        if (r.kind === kind) r.intervals.forEach(i => spread(slots, base(r.date), i));
      }
    }
    return slots;
  }

  // [{t, v}] with t in wall seconds. v is null where there is nothing to say: after the report was
  // made, or a ratio with nothing under it.
  function series(data, F, { bucket, metric }) {
    const size = BUCKETS[bucket];
    const start = D.day(F.from) * 86400;
    const end = (D.day(F.to) + 1) * 86400;
    const now = CC.filters.now(data);
    const horizon = now ? D.day(now.date) * 86400 + now.minute * 60 : Infinity;
    // weeks start on Monday; 1970-01-01 was a Thursday
    const first = size === BUCKETS['1w'] ? D.day(D.weekStart(F.from)) * 86400 : start;
    const out = [];
    for (let t = first; t < end; t += size) out.push({ t, v: t >= horizon ? null : 0 });
    const add = (values, at, v) => { const i = Math.floor((at - first) / size); if (values[i] !== null) values[i] += v; };
    const collect = fill => {
      const values = out.map(p => p.v);
      fill(values);
      return values;
    };
    let values;
    if (metric === 'merges') {
      values = collect(v => landed(data, F).forEach(r => add(v, D.day(r.date) * 86400, r.prs + r.other_merges)));
    } else if (metric === 'parallel') {
      const sum = hourly(data, F, 'sum'), wall = hourly(data, F, 'union');
      const s = collect(v => sum.forEach((x, h) => add(v, start + h * 3600, x)));
      const u = collect(v => wall.forEach((x, h) => add(v, start + h * 3600, x)));
      values = s.map((x, i) => (x === null || !u[i] ? null : Math.max(1, x / u[i])));
    } else {
      const slots = hourly(data, F, metric);
      values = collect(v => slots.forEach((x, h) => add(v, start + h * 3600, x)));
    }
    return out.map((p, i) => ({ t: p.t, v: values[i] }));
  }

  function totals(data, F) {
    const list = rows(data, F);
    const tokens = { input: 0, output: 0, cache_create_5m: 0, cache_create_1h: 0, cache_read: 0, iterations: 0 };
    let cost = 0, unattributed = 0, sumSec = 0, messages = 0, replies = 0, timeless = false;
    const sessions = new Set();
    for (const r of list) {
      cost += r.cost_usd;
      unattributed += r.unattributed_usd || 0;
      sumSec += r.active_sec;
      if (r.messages === null) timeless = true;
      messages += r.messages || 0;
      replies += r.replies || 0;
      sessions.add(r.file || r.project + '\0' + r.session_id);
      for (const k of Object.keys(tokens)) tokens[k] += r.tokens[k] || 0;
    }
    let unionSec = 0;
    for (const intervals of union(data, F).values()) unionSec += length(intervals);
    const prompt = tokens.input + tokens.cache_create_5m + tokens.cache_create_1h + tokens.cache_read;
    const git = data.runs_git && data.runs_git.enabled;
    const merges = git && !F.cut ? landed(data, F).reduce((s, r) => s + r.prs + r.other_merges, 0) : null;
    return {
      cost, unattributed, tokens, sumSec, unionSec, merges,
      cacheHit: prompt ? tokens.cache_read / prompt : null,
      // minute rounding must not make one thread look like less than one
      parallel: unionSec ? Math.max(1, sumSec / unionSec) : null,
      avgPerDaySec: F.days ? unionSec / F.days : 0,
      messages: timeless ? null : messages,
      replies: timeless ? null : replies,
      sessions: timeless ? null : sessions.size,
    };
  }

  // Change from `prev` to `cur` in percent; null when there is nothing to compare with.
  const delta = (cur, prev) => (prev === null || prev === undefined || cur === null || !prev ? null : (cur - prev) / prev * 100);

  CC.select = CC.select || {};
  CC.select.time = { rows, union, within, mergeIntervals, length, series, totals, delta, landed, BUCKETS };
})();
