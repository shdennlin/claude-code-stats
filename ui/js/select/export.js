// "Export filtered JSON", in the shape it has always had.
(() => {
  const CC = globalThis.CC;
  const D = CC.date;

  function filtered(data, F) {
    const T = CC.select.time;
    const totals = T.totals(data, F);
    const sessions_list = CC.select.breakdown.sessions(data, F);
    const active = new Map();
    for (const r of T.rows(data, F)) active.set(r.date, (active.get(r.date) || 0) + r.active_sec);
    const union = T.union(data, F);
    const daily = (data.daily || [])
      .filter(d => d.date >= F.from && d.date <= F.to)
      .map(d => ({ date: d.date, active_sec: active.get(d.date) || 0, active_sec_union: T.length(union.get(d.date) || []) }));
    return {
      active: totals.sumSec,
      sessions: sessions_list.length,
      messages: totals.messages,
      cost: totals.cost,
      tokens: totals.tokens,
      days: Math.max(1, D.span(F.from, F.to)),
      daily,
      sessions_list,
      union: totals.unionSec,
    };
  }

  CC.select.export = { filtered };
})();
