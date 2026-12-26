// Spending and quota percent over time. Times here are unix seconds, as the quota samples are.
(() => {
  const CC = globalThis.CC;
  const WEEK_SEC = 7 * 86400;
  const WEEKS_SHOWN = 6;
  const seriesOf = (quota, window) => (quota && quota.series[window]) || [];

  function make(data) {
    const offset = unix => CC.offsetAt(data.summary, unix);
    const midnight = date => {
      const wall = Date.parse(date + 'T00:00:00Z') / 1000;
      return wall - offset(wall - offset(wall));
    };
    const hourOf = t => { const off = offset(t); return Math.floor((t + off) / 3600) * 3600 - off; };

    // [unix time of the hour's start, dollars] for every hour that has cost
    function costHours(rows) {
      const out = [];
      for (const r of rows) {
        const start = midnight(r.date);
        (r.by_hour_cost || []).forEach((v, i) => { if (v) out.push([start + i * 3600, v]); });
      }
      return out;
    }

    // Only samples whose dollars can be in the report: --days / --from / --to cut transcripts, not quota.
    function covered(quota, window) {
      const from = midnight(data.summary.earliest), to = midnight(data.summary.latest) + 86400;
      return seriesOf(quota, window).filter(i => i.t >= from && i.t < to);
    }

    // What 100% of a window is worth in dollars. Each percent was earned by the spending since the
    // sample before it, so every hour between two adjacent readings counts, not just the sampled ones.
    function estimate(hours, increments) {
      const spent = new Set();
      let pctSeen = 0, previous = null;
      for (const i of increments) {
        if (!i.gapped) {
          for (let h = hourOf(previous === null ? i.t : previous); h <= i.t; h += 3600) spent.add(h);
          pctSeen += i.norm;
        }
        previous = i.t;
      }
      if (pctSeen < 50) return null; // integer percentages: less than this is mostly rounding
      const usd = hours.reduce((sum, [t, v]) => (spent.has(t) ? sum + v : sum), 0);
      return { usd: 100 * usd / pctSeen, pctSeen };
    }

    function quotaValue(rows, quota, window) {
      if (quota && quota.costs_complete === false) return null;
      return estimate(costHours(rows), covered(quota, window));
    }

    // One entry per week between scheduled resets. `partial`: not watched from its start to its end.
    function quotaWeeks(rows, quota) {
      const series = seriesOf(quota, 'week');
      if (!series.length) return [];
      const cuts = quota.resets.filter(r => r.kind === 'scheduled').map(r => r.t).sort((a, b) => a - b);
      const hours = costHours(rows), inReport = new Set(covered(quota, 'week')), weeks = [];
      let cut = 0, part = [], opened = null;
      const flush = closed => {
        if (!part.length) return;
        const e = quota.costs_complete === false ? null : estimate(hours, part.filter(i => inReport.has(i)));
        const late = opened === null || part[0].t - opened > 36 * 3600;
        weeks.push({ from: part[0].t, burned: part.reduce((s, i) => s + i.norm, 0), usd: e && e.usd, partial: late || !closed });
        part = [];
      };
      for (const i of series) {
        if (cut < cuts.length && i.t >= cuts[cut]) {
          flush(true);
          while (cut < cuts.length && i.t >= cuts[cut]) opened = cuts[cut++];
        }
        part.push(i);
      }
      flush(false);
      return weeks;
    }

    // One curve per weekly window, hour by hour since it opened: `points` is everything burned (also
    // what an extra reset wiped), `meter` is what the dashboard read.
    function weekCurves(quota, now, normalized) {
      const windows = [];
      for (const i of seriesOf(quota, 'week')) {
        const last = windows[windows.length - 1];
        if (last && Math.abs(i.reset - last.reset) <= 3600) last.items.push(i);
        else windows.push({ reset: i.reset, items: [i] });
      }
      return windows.slice(-WEEKS_SHOWN).map(({ reset, items }) => {
        const start = reset - WEEK_SEC;
        const hours = Math.max(0, Math.min(168, Math.floor((now - start) / 3600)));
        const points = [], meter = [];
        let burned = 0, level = 0, next = 0;
        for (let h = 0; h <= hours; h++) {
          for (; next < items.length && items[next].t <= start + h * 3600; next++) {
            burned += normalized ? items[next].norm : items[next].pct;
            level = items[next].level;
          }
          points.push({ x: h, y: burned });
          meter.push({ x: h, y: level });
        }
        return { start, reset, points, meter };
      });
    }

    // Everything burned since the last scheduled weekly reset, including what an extra reset wiped.
    function weekTotal(quota, window, now, normalized) {
      const series = seriesOf(quota, window);
      if (!series.length) return null;
      const scheduled = quota.resets.filter(r => r.kind === 'scheduled' && r.t <= now).map(r => r.t);
      const since = scheduled.length ? Math.max(...scheduled) : now - WEEK_SEC;
      return series.filter(i => i.t >= since && i.t <= now).reduce((s, i) => s + (normalized ? i.norm : i.pct), 0);
    }

    // The latest reading of a window that is still running, or null.
    function reading(quota, window, now) {
      const series = seriesOf(quota, window);
      const last = series[series.length - 1];
      return last && last.reset > now ? { level: last.level, reset: last.reset } : null;
    }

    // Per bucket: dollars per hour and quota percent per hour (null = no sample to say anything with).
    function burnBuckets(rows, quota, sizeH, fromDate, toDate, normalized, now = Infinity) {
      const size = sizeH * 3600;
      const first = midnight(fromDate), end = Math.min(midnight(toDate) + 86400, now);
      const out = [];
      for (let start = first; start < end; start += size) out.push({ start, costTotal: 0, h5: null, week: null, fable: null });
      const bucketOf = t => (t >= first && t < end ? out[Math.floor((t - first) / size)] : undefined);
      for (const [t, usd] of costHours(rows)) {
        const b = bucketOf(t);
        if (b) b.costTotal += usd;
      }
      for (const [key, window] of [['h5', '5h'], ['week', 'week'], ['fable', 'fable']]) {
        for (const i of seriesOf(quota, window)) {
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
      const change = (cur, prev) => ({ now: cur, prev, pct: cur !== null && prev ? (cur / prev - 1) * 100 : null });
      const hours = costHours(rows);
      const cost = (a, b) => hours.reduce((sum, [t, usd]) => {
        const stop = Math.min(t + 3600, now); // the hour in progress was all spent before now
        const overlap = Math.min(stop, b) - Math.max(t, a);
        return overlap > 0 ? sum + usd * overlap / (stop - t) : sum;
      }, 0);
      const pct = (window, a, b) => {
        const hit = seriesOf(quota, window).filter(i => !i.gapped && i.t > a && i.t <= b);
        return hit.length ? hit.reduce((s, i) => s + (normalized ? i.norm : i.pct), 0) : null;
      };
      const of = window => change(pct(window, mid, now), pct(window, start, mid));
      return { cost: change(cost(mid, now), cost(start, mid)), h5: of('5h'), week: of('week'), fable: of('fable') };
    }

    return { costHours, covered, estimate, quotaValue, quotaWeeks, weekCurves, weekTotal, reading, burnBuckets, burnChange, midnight };
  }

  // Whether there is anything to draw: with no source at all `quota` is present but empty.
  const sampled = data => !!data.quota && Object.values(data.quota.series || {}).some(s => s.length);

  CC.select.burn = { make, sampled, WEEK_SEC };
})();
