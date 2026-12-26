// Dates are 'YYYY-MM-DD' in the scan time zone. Times are "wall seconds": seconds since the epoch
// read off a scan-TZ clock, so formatting them as UTC shows scan-TZ dates and hours.
(() => {
  const CC = globalThis.CC || (globalThis.CC = {});
  const dayNumber = date => Date.parse(date + 'T00:00:00Z') / 86400000;
  const fromDay = n => new Date(n * 86400000).toISOString().slice(0, 10);
  CC.date = {
    day: dayNumber,
    fromDay,
    add: (date, n) => fromDay(dayNumber(date) + n),
    weekday: date => (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7, // 0 = Monday
    weekStart: date => fromDay(dayNumber(date) - CC.date.weekday(date)),
    span: (from, to) => Math.max(0, dayNumber(to) - dayNumber(from) + 1),
    list: (from, to) => Array.from({ length: CC.date.span(from, to) }, (_, i) => fromDay(dayNumber(from) + i)),
    weekdays: (from, to) => CC.date.list(from, to).filter(d => CC.date.weekday(d) < 5).length,
  };

  const num = (n, digits = 2) => Number(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const int = n => Math.round(Number(n)).toLocaleString('en-US');
  CC.format = {
    num,
    int,
    usd: n => '$' + num(n, Math.abs(n) >= 1000 ? 0 : 2),
    hms(sec) {
      const s = Math.max(0, Math.floor(sec));
      const two = v => String(v).padStart(2, '0');
      return int(Math.floor(s / 3600)) + 'h ' + two(Math.floor(s % 3600 / 60)) + 'm ' + two(s % 60) + 's';
    },
    hours: sec => num(sec / 3600, 1) + ' h',
    duration(sec) {
      const s = Math.max(0, sec);
      if (s < 60) return Math.round(s) + 's';
      if (s < 3600) return num(s / 60, 1) + 'm';
      return num(s / 3600, 1) + 'h';
    },
    tokens: n => (n >= 1e9 ? num(n / 1e9) + 'B' : n >= 1e6 ? num(n / 1e6) + 'M' : n >= 1e3 ? num(n / 1e3, 1) + 'k' : int(n)),
    percent: (n, digits = 0) => (n === null || n === undefined ? '—' : num(n, digits) + '%'),
    stamp: wall => new Date(wall * 1000).toISOString().slice(0, 16).replace('T', ' '),
  };
  CC.totalTokens = t => t.input + t.output + t.cache_create_5m + t.cache_create_1h + t.cache_read;

  // Offset of the scan time zone at a unix instant, in seconds.
  CC.offsetAt = (summary, unix) => {
    const changes = summary.tz_offsets;
    if (changes && changes.length) {
      let offset = changes[0][1];
      for (const [from, value] of changes) if (from <= unix) offset = value; else break;
      return offset;
    }
    const m = /^([+-])(\d{2}):?(\d{2})$/.exec(summary.tz_offset || '');
    return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60) : 0;
  };
  CC.wall = (summary, unix) => unix + CC.offsetAt(summary, unix);
})();
