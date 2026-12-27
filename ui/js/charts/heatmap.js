// Weekday × hour with marginal bars, and a calendar of every day.
(() => {
  const CC = globalThis.CC;
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, '0'));
  const shades = color => ['#1b1f2b', color];

  function week(grid, { format, color }) {
    const C = CC.charts.COLORS, esc = CC.charts.esc;
    const data = [];
    grid.cells.forEach((row, wd) => row.forEach((v, h) => data.push([h, wd, v])));
    const max = Math.max(1e-9, ...data.map(d => d[2]));
    const category = (values, extra) => CC.charts.axis({ type: 'category', data: values, splitLine: { show: false }, ...extra });
    const value = extra => CC.charts.axis({ type: 'value', splitNumber: 2, axisLabel: { color: C.text, fontSize: 10, formatter: v => format(v) }, ...extra });
    return {
      animation: false, backgroundColor: 'transparent',
      grid: [{ left: 46, top: 12, right: 190, height: 252 }, { right: 14, top: 12, width: 150, height: 252 },
        { left: 46, right: 190, top: 300, height: 86 }],
      xAxis: [category(HOURS), value({ gridIndex: 1 }), category(HOURS, { gridIndex: 2 })],
      yAxis: [category(DAYS, { inverse: true }), category(DAYS, { gridIndex: 1, inverse: true, axisLabel: { show: false } }), value({ gridIndex: 2 })],
      visualMap: { show: false, min: 0, max, seriesIndex: 0, inRange: { color: shades(color) } },
      tooltip: CC.charts.tooltip({
        formatter: p => {
          if (p.seriesIndex === 0) {
            const [h, wd, v] = p.value;
            return esc(DAYS[wd] + ' ' + HOURS[h] + ':00') + '<br><b>' + esc(format(v)) + '</b> on average over ' + grid.occurrences[wd] + ' week(s)';
          }
          return esc(p.name) + ' <b>' + esc(format(p.value)) + '</b> average';
        },
      }),
      series: [
        { type: 'heatmap', data, itemStyle: { borderColor: C.panel, borderWidth: 2 } },
        { type: 'bar', xAxisIndex: 1, yAxisIndex: 1, data: grid.byWeekday, itemStyle: { color } },
        { type: 'bar', xAxisIndex: 2, yAxisIndex: 2, data: grid.byHour, itemStyle: { color } },
      ],
    };
  }

  function calendar(days, { format, color }) {
    const C = CC.charts.COLORS, esc = CC.charts.esc;
    const max = Math.max(1e-9, ...days.map(d => d.v));
    return {
      animation: false, backgroundColor: 'transparent',
      visualMap: { show: false, min: 0, max, inRange: { color: shades(color) } },
      calendar: {
        top: 26, left: 40, right: 14, cellSize: [days.length > 200 ? 'auto' : 18, 15], range: [days[0].date, days[days.length - 1].date],
        itemStyle: { color: '#1b1f2b', borderColor: C.panel, borderWidth: 3 }, splitLine: { show: false },
        dayLabel: { color: C.text, firstDay: 1, fontSize: 10 }, monthLabel: { color: C.text }, yearLabel: { show: false },
      },
      tooltip: CC.charts.tooltip({ formatter: p => esc(p.value[0]) + ' <b>' + esc(format(p.value[1])) + '</b>' }),
      series: { type: 'heatmap', coordinateSystem: 'calendar', data: days.map(d => [d.date, d.v]) },
    };
  }

  CC.charts.heatmap = { week, calendar, DAYS };
})();
