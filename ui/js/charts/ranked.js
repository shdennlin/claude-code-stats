// Small shared chart shapes: lines over dates, bars by hour, the weekly curve, run dots.
(() => {
  const CC = globalThis.CC;

  function lines(labels, series, { format, type = 'line', stack } = {}) {
    const C = CC.charts.COLORS, esc = CC.charts.esc;
    return {
      animation: false, backgroundColor: 'transparent',
      grid: { left: 56, right: 14, top: series.length > 1 ? 34 : 12, bottom: 26 },
      legend: series.length > 1 ? { top: 0, textStyle: { color: C.text }, type: 'scroll' } : undefined,
      xAxis: CC.charts.axis({ type: 'category', data: labels, splitLine: { show: false } }),
      yAxis: CC.charts.axis({ type: 'value', splitNumber: 3, axisLabel: { color: C.text, fontSize: 10, formatter: v => format(v) } }),
      tooltip: CC.charts.tooltip({
        trigger: 'axis',
        formatter: params => esc(params[0].axisValue) + '<br>' + params.filter(p => p.value !== null && p.value !== undefined)
          .map(p => p.marker + esc(p.seriesName) + ' <b>' + esc(format(p.value)) + '</b>').join('<br>'),
      }),
      series: series.map(s => ({
        name: s.name, type: s.type || type, data: s.values, stack: stack || s.stack, showSymbol: s.symbol || false,
        areaStyle: s.area ? { opacity: 0.55 } : undefined, step: s.step ? 'middle' : undefined,
        itemStyle: { color: s.color }, lineStyle: { color: s.color, width: s.width || 1.6, type: s.dashed ? 'dashed' : 'solid' },
      })),
    };
  }

  // The weekly meter: hour 0..168 since the reset. curves come from select/burn weekCurves.
  function week(curves, { forecast, format }) {
    const C = CC.charts.COLORS, esc = CC.charts.esc;
    const line = (name, data, color, width, extra) => ({ name, type: 'line', showSymbol: false, data, lineStyle: { color, width }, itemStyle: { color }, ...extra });
    const series = curves.map((curve, i) => {
      const age = curves.length - 1 - i; // 0: the running week
      const color = age === 0 ? C.week : age === 1 ? '#a978ff' : 'rgba(139,147,167,' + Math.max(0.2, 0.7 - age * 0.12) + ')';
      const name = age === 0 ? 'this week' : 'week of ' + new Date(curve.start * 1000).toISOString().slice(0, 10);
      return line(name, curve.points.map(p => [p.x, p.y]), color, age === 0 ? 3 : 1.4);
    });
    series.push(line('steady pace to 100%', [[0, 0], [168, 100]], C.muted, 1, { lineStyle: { color: C.muted, type: 'dashed', width: 1 } }));
    const running = curves[curves.length - 1];
    if (forecast && running) {
      const now = running.points[running.points.length - 1];
      const toward = value => [[now.x, now.y], [168, now.y + (value - forecast.level)]];
      series.push(line('forecast', toward(forecast.at_reset), C.week, 2, { lineStyle: { color: C.week, type: 'dashed', width: 2 } }));
      if (forecast.high > forecast.low) {
        for (const [name, v] of [['forecast low', forecast.low], ['forecast high', forecast.high]]) {
          series.push(line(name, toward(v), C.week, 1, { lineStyle: { color: C.week, opacity: 0.4, type: 'dotted', width: 1 } }));
        }
      }
    }
    return {
      animation: false, backgroundColor: 'transparent',
      grid: { left: 48, right: 16, top: 36, bottom: 30 },
      legend: { top: 0, textStyle: { color: C.text }, type: 'scroll' },
      xAxis: CC.charts.axis({ type: 'value', min: 0, max: 168, interval: 24, axisLabel: { color: C.text, formatter: v => 'day ' + (v / 24) } }),
      yAxis: CC.charts.axis({ type: 'value', min: 0, axisLabel: { color: C.text, formatter: v => format(v) } }),
      tooltip: CC.charts.tooltip({
        trigger: 'axis',
        formatter: params => {
          const at = params[0].value[0];
          return esc('day ' + Math.floor(at / 24) + ' ' + String(Math.floor(at % 24)).padStart(2, '0') + 'h') + '<br>' +
            params.map(p => p.marker + esc(p.seriesName) + ' <b>' + esc(format(p.value[1])) + '</b>').join('<br>');
        },
      }),
      series,
    };
  }

  // Every run as a dot (log scale), with the weekly median and P90 over them. Times are wall seconds.
  function runDots(runs, weekly, { from, to, wall }) {
    const C = CC.charts.COLORS, esc = CC.charts.esc, duration = CC.format.duration;
    const floor = v => Math.max(v / 60, 0.05);
    const dots = (name, list, style) => ({ name, type: 'scatter', symbolSize: 5, itemStyle: style,
      data: list.map(r => ({ value: [wall(r.start) * 1000, floor(r.dur_sec)], run: r })) });
    const line = (name, key, color, type) => ({ name, type: 'line', itemStyle: { color }, lineStyle: { color, type, width: 2 },
      data: weekly.filter(w => w.ok).map(w => [Date.parse(w.week + 'T00:00:00Z') + 3.5 * 86400000, floor(w[key])]) });
    return {
      useUTC: true, animation: false, backgroundColor: 'transparent', grid: { left: 44, right: 10, top: 10, bottom: 24 },
      xAxis: CC.charts.axis({ type: 'time', min: from * 1000, max: to * 1000, splitLine: { show: false },
        axisLabel: { color: C.text, fontSize: 10, hideOverlap: true, formatter: v => new Date(v).toISOString().slice(5, 10) } }),
      yAxis: CC.charts.axis({ type: 'log', min: 0.05, axisLabel: { color: C.text, fontSize: 10, formatter: v => duration(v * 60) } }),
      tooltip: CC.charts.tooltip({
        formatter: p => (p.data.run
          ? esc(p.data.run.date + ' · ' + duration(p.data.run.dur_sec) + ' · ' + (p.data.run.interrupts || 0) + ' interrupt(s)')
          : esc(p.seriesName + ' ' + duration(p.value[1] * 60))),
      }),
      series: [
        dots('ended on its own', runs.filter(r => !r.ended_by_interrupt), { color: 'rgba(124,158,255,.5)' }),
        dots('you interrupted', runs.filter(r => r.ended_by_interrupt), { color: 'transparent', borderColor: C.cost, borderWidth: 1.4 }),
        line('weekly median', 'median', C.parallel, 'solid'),
        line('weekly P90', 'p90', C.agentMain, 'dashed'),
      ],
    };
  }

  CC.charts.ranked = { lines, week, runDots };
})();
