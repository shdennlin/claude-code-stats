// Ranking any dimension by any metric, and the projects table.
(() => {
  const CC = globalThis.CC;
  const D = CC.date;
  const T = () => CC.select.time;
  const SPARK_POINTS = 30;
  const DIMENSIONS = [
    ['project', 'Project'], ['model', 'Model'], ['skill', 'Skill'], ['plugin', 'Plugin'], ['tool', 'Tool'],
    ['mcp', 'MCP server'], ['branch', 'Branch'], ['content', 'Content'], ['stop', 'Stop reason'],
  ];
  const METRICS = {
    project: ['cost', 'time', 'tokens', 'messages'], model: ['cost', 'tokens', 'messages'],
    skill: ['cost', 'tokens', 'messages'], plugin: ['cost', 'tokens', 'messages'], tool: ['messages'],
    mcp: ['messages'], branch: ['cost', 'time', 'tokens', 'messages'], content: ['messages'], stop: ['messages'],
  };
  const metricsFor = dim => METRICS[dim];
  // Time here adds sessions up, unlike the wall-clock "Active hours" on the overview.
  const METRIC_LABELS = { cost: 'Cost', time: 'Active time (sum)', tokens: 'Tokens', messages: 'Replies / uses' };
  const SUM_NOTE = 'Hours are summed over sessions: parallel sessions count twice.';

  const counts = map => Object.entries(map || {}).map(([k, n]) => [k, { messages: n }]);
  const usage = map => Object.entries(map || {}).map(([k, u]) => [k, { cost: u.cost_usd, tokens: u.tokens, messages: u.messages }]);

  // What one session-day contributes to each key of a dimension.
  const ENTRIES = {
    project: r => [[r.project, { cost: r.cost_usd, time: r.active_sec, tokens: CC.totalTokens(r.tokens), messages: r.replies }]],
    model: r => Object.entries(r.by_model || {}).map(([k, m]) => [k, { cost: m.cost_usd, tokens: CC.totalTokens(m.tokens), messages: m.messages }]),
    skill: r => usage(r.by_skill_usage),
    plugin: r => usage(r.by_plugin_usage),
    tool: r => counts(r.by_tool),
    mcp: r => counts(r.by_mcp_server),
    branch: r => Object.entries(r.by_branch || {}).map(([k, b]) => [r.project + ' · ' + k,
      { cost: b.cost_usd, time: b.active_sec, tokens: CC.totalTokens(b.tokens), messages: b.messages }]),
    content: r => counts(r.by_content_type),
    stop: r => counts(r.by_stop_reason),
  };

  function sums(rows, dim, metric, perDay) {
    const total = new Map();
    for (const r of rows) {
      for (const [key, v] of ENTRIES[dim](r)) {
        const n = v[metric] || 0;
        total.set(key, (total.get(key) || 0) + n);
        if (perDay) {
          if (!perDay.has(key)) perDay.set(key, new Map());
          perDay.get(key).set(r.date, (perDay.get(key).get(r.date) || 0) + n);
        }
      }
    }
    return total;
  }

  // Daily values folded into at most SPARK_POINTS points.
  function spark(days, F) {
    const size = Math.max(1, Math.ceil(F.days / SPARK_POINTS));
    const out = new Array(Math.ceil(F.days / size)).fill(0);
    for (const [date, v] of days || []) out[Math.floor((D.day(date) - D.day(F.from)) / size)] += v;
    return out;
  }

  // [{key, value, share, prev, spark}], largest first. prev is null without a previous period,
  // or with the comparison switched off.
  function rank(data, F, dim, metric) {
    if (!METRICS[dim].includes(metric)) return [];
    const perDay = new Map();
    const current = sums(T().rows(data, F), dim, metric, perDay);
    const before = F.compare ? F.previous() : null;
    let previous = before ? sums(T().rows(data, before), dim, metric) : null;
    // Only a project's cost, time and tokens can be cut at a time of day. For everything else an
    // unfinished day is left out of both periods, so like is compared with like.
    let compared = current;
    if (before && before.cut && !(dim === 'project' && metric !== 'messages')) {
      const today = CC.filters.now(data).date;
      const done = list => list.length ? sums(list, dim, metric) : null;
      const past = T().rows(data, before).filter(r => r.date < before.cut.date);
      compared = sums(T().rows(data, F).filter(r => r.date < today), dim, metric);
      previous = F.from < today ? done(past) || new Map() : null;
    }
    const whole = [...current.values()].reduce((a, b) => a + b, 0);
    return [...current]
      .filter(([, v]) => v > 0)
      .map(([key, value]) => ({
        key, value,
        share: whole ? value / whole * 100 : 0,
        // `value` against `prev` only when both cover the same stretch: otherwise compare `compared`
        compared: previous ? compared.get(key) || 0 : null,
        prev: previous ? previous.get(key) || 0 : null,
        spark: spark(perDay.get(key), F),
      }))
      .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
  }

  // Every project with anything inside the dates, idle ones included, for the picker: [{key, value: seconds}].
  function projectChoices(data, F) {
    return [...sums(T().rows(data, F), 'project', 'time')]
      .map(([key, value]) => ({ key, value }))
      .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
  }

  // Trends, hours, models and sessions of up to four keys of one dimension.
  function detail(data, F, dim, keys) {
    const dates = D.list(F.from, F.to);
    const wanted = keys.slice(0, 4);
    const trends = {}, byHour = dim === 'project' ? {} : null, byModel = {};
    for (const k of wanted) {
      trends[k] = dates.map(date => ({ date, cost: 0, time: 0, tokens: 0, messages: 0 }));
      byModel[k] = new Map();
      if (byHour) byHour[k] = new Array(24).fill(0);
    }
    const sessions = new Map();
    for (const r of T().rows(data, F)) {
      for (const [key, v] of ENTRIES[dim](r)) {
        if (!trends[key]) continue;
        const slot = trends[key][D.day(r.date) - D.day(F.from)];
        for (const m of ['cost', 'time', 'tokens', 'messages']) slot[m] += v[m] || 0;
        if (byHour) (r.by_hour || []).forEach((s, h) => { byHour[key][h] += s; });
        const models = dim === 'model' ? [[key, { cost_usd: v.cost, tokens: null }]]
          : dim === 'project' ? Object.entries(r.by_model || {}) : [];
        for (const [name, m] of models) {
          const at = byModel[key].get(name) || { model: name, cost: 0, tokens: 0 };
          at.cost += m.cost_usd || 0;
          at.tokens += m.tokens ? CC.totalTokens(m.tokens) : v.tokens || 0;
          byModel[key].set(name, at);
        }
        const id = r.file || r.project + '\0' + r.session_id;
        const s = sessions.get(id) || { session_id: r.session_id, project: r.project, title: r.title, date: r.date, cost: 0, active: 0, counted: new Set() };
        if (!s.counted.has(r.date)) { s.counted.add(r.date); s.cost += r.cost_usd; s.active += r.active_sec; }
        if (r.date < s.date) s.date = r.date;
        sessions.set(id, s);
      }
    }
    return {
      trends, byHour,
      byModel: Object.fromEntries(Object.entries(byModel).map(([k, m]) => [k, [...m.values()].sort((a, b) => b.cost - a.cost)])),
      sessions: [...sessions.values()].map(({ counted, ...s }) => s).sort((a, b) => b.cost - a.cost),
    };
  }

  // One row per session inside the filter, its days recombined.
  function sessions(data, F) {
    const map = new Map();
    const add = (target, key, value) => {
      if (typeof value === 'number') target[key] = (target[key] || 0) + value;
      else if (Array.isArray(value)) {
        if (key.startsWith('by_')) target[key] = value.map((v, i) => v + ((target[key] || [])[i] || 0));
        else target[key] = [...new Set([...(target[key] || []), ...value])];
      } else if (value && typeof value === 'object') {
        target[key] = target[key] || {};
        for (const [k, v] of Object.entries(value)) add(target[key], k, v);
      }
    };
    for (const row of T().rows(data, F)) {
      const id = row.file || row.project + '\0' + row.session_id;
      let into = map.get(id);
      if (!into) {
        into = JSON.parse(JSON.stringify(row));
        delete into.date;
        map.set(id, into);
      } else {
        for (const [k, v] of Object.entries(row)) add(into, k, v);
        if (row.start < into.start) into.start = row.start;
        if (row.end > into.end) into.end = row.end;
      }
    }
    return [...map.values()];
  }

  // What the "average per day" column divides: [label, explanation, numerator, denominator].
  const AVG_BASIS = {
    active_days: ['Active days (default)', 'Project active time ÷ days you worked on it.', p => p.active_sec, p => p.days_active],
    active_weekdays: ['Active weekdays only', 'Weekday active time ÷ weekdays you worked on it.', p => p.weekday_active_sec, p => p.weekdays_active],
    filter_weekdays: ['Filter weekdays (spread)', 'Active time ÷ every Mon–Fri in the date range.', p => p.active_sec, (p, F) => D.weekdays(F.from, F.to)],
    project_span_days: ['Project span days (first→last)', 'Active time ÷ days from its first to its last activity.', p => p.active_sec, p => p.span_days],
    project_span_weekdays: ['Project span weekdays (first→last)', 'Active time ÷ Mon–Fri from first to last activity.', p => p.active_sec, p => p.span_weekdays],
    project_to_now_days: ['Project to now (days)', 'Active time ÷ days from first activity to the latest data.', p => p.active_sec, p => p.span_to_now_days],
    project_to_now_weekdays: ['Project to now (weekdays)', 'Active time ÷ Mon–Fri from first activity to the latest data.', p => p.active_sec, p => p.span_to_now_weekdays],
  };

  function projectTable(data, F, basis) {
    const map = new Map();
    for (const s of sessions(data, F)) {
      let p = map.get(s.project);
      if (!p) {
        p = { name: s.project, active_sec: 0, total_sec: 0, sessions: 0, messages: 0, replies: 0, tokens_total: 0, cost: 0,
          first: s.start, last: s.end, models: new Set(), days: new Map(), by_hour: new Array(24).fill(0),
          by_weekday: new Array(7).fill(0), by_skill: {}, by_tool: {} };
        map.set(s.project, p);
      }
      p.active_sec += s.active_sec;
      p.total_sec += s.total_sec;
      p.sessions += 1;
      p.messages += s.messages || 0;
      p.replies += s.replies || 0;
      p.tokens_total += CC.totalTokens(s.tokens);
      p.cost += s.cost_usd;
      if (s.start < p.first) p.first = s.start;
      if (s.end > p.last) p.last = s.end;
      for (const m of s.models || []) p.models.add(m);
      (s.by_hour || []).forEach((v, i) => { p.by_hour[i] += v; });
      (s.by_weekday || []).forEach((v, i) => { p.by_weekday[i] += v; });
      for (const key of ['by_skill', 'by_tool']) {
        for (const [k, n] of Object.entries(s[key] || {})) p[key][k] = (p[key][k] || 0) + n;
      }
    }
    for (const r of T().rows(data, F)) {
      if (r.active_sec > 0) map.get(r.project).days.set(r.date, (map.get(r.project).days.get(r.date) || 0) + r.active_sec);
    }
    const unions = new Map();
    for (const r of T().within(data.activity, F)) {
      const key = r.project + '\0' + r.date;
      if (!unions.has(key)) unions.set(key, { project: r.project, list: [] });
      unions.get(key).list.push(...r.intervals);
    }
    const unionSec = new Map();
    for (const { project, list } of unions.values()) {
      unionSec.set(project, (unionSec.get(project) || 0) + T().length(T().mergeIntervals(list)));
    }
    const today = data.summary.latest;
    const whole = [...map.values()].reduce((s, p) => s + p.active_sec, 0);
    return [...map.values()].map(p => {
      const { days, models, ...rest } = p;
      const first = p.first.slice(0, 10), last = p.last.slice(0, 10);
      const weekdays = [...days].filter(([d]) => D.weekday(d) < 5);
      const union_sec = unionSec.get(p.name) || 0;
      const row = {
        ...rest,
        union_sec,
        models_arr: [...models],
        ratio: p.total_sec ? p.active_sec / p.total_sec * 100 : 0,
        share: whole ? p.active_sec / whole * 100 : 0,
        days_active: days.size,
        weekdays_active: weekdays.length,
        weekday_active_sec: weekdays.reduce((s, [, v]) => s + v, 0),
        sessions_per_day: days.size ? p.sessions / days.size : 0,
        span_days: D.span(first, last),
        span_weekdays: D.weekdays(first, last),
        span_to_now_days: D.span(first, today),
        span_to_now_weekdays: D.weekdays(first, today),
        parallelism: union_sec ? Math.max(1, p.active_sec / union_sec) : 0,
      };
      const [, , numerator, denominator] = AVG_BASIS[basis] || AVG_BASIS.active_days;
      const over = denominator(row, F);
      row.avg_per_day = over > 0 ? numerator(row) / over : 0;
      return row;
    });
  }

  CC.select.breakdown = { DIMENSIONS, AVG_BASIS, METRIC_LABELS, SUM_NOTE, metricsFor, rank, projectChoices, detail, sessions, projectTable };
})();
