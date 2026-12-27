// Stacked tracks over one shared time axis. Times are wall seconds, drawn with useUTC so the axis
// reads in the scan time zone whatever the browser's is.
(() => {
  const CC = globalThis.CC;
  const TRACK = 108, GAP = 30, TOP = 34;

  const height = tracks => TOP + tracks.length * (TRACK + GAP) + 50;

  // midnight ticks name the date, the others the time
  const tick = value => {
    const iso = new Date(value).toISOString();
    return iso.slice(11, 16) === '00:00' ? iso.slice(5, 10) : iso.slice(11, 16);
  };

  // tracks: [{key, title, format, series: [{name, color, type, data: [[wallSec, v]], stack, dashed, faint}],
  //           lines: [{t, label, color, type}], areas: [{from, to, label}]}]
  function option(tracks, { from, to, step, zoom }) {
    const C = CC.charts.COLORS, esc = CC.charts.esc;
    const formatOf = new Map();
    const series = [];
    tracks.forEach((track, i) => {
      track.series.forEach((s, j) => {
        const id = track.key + ':' + j;
        formatOf.set(id, track.format);
        series.push({
          id, name: s.name, type: s.type || 'bar', xAxisIndex: i, yAxisIndex: i, stack: s.stack,
          // a point with no neighbour draws no line segment, so it gets a dot
          data: s.data.map(([t, v], k) => {
            const alone = s.type === 'line' && v !== null && (s.data[k - 1] || [])[1] == null && (s.data[k + 1] || [])[1] == null;
            return alone ? { value: [t * 1000, v], symbolSize: 4 } : { value: [t * 1000, v], symbolSize: 0 };
          }),
          showSymbol: true, symbol: 'circle', connectNulls: false, barMaxWidth: 26,
          itemStyle: { color: s.color, opacity: s.faint ? 0.45 : 1 },
          lineStyle: { color: s.color, width: s.faint || s.dashed ? 1 : 1.6, type: s.dashed ? 'dashed' : 'solid', opacity: s.faint ? 0.6 : 1 },
          z: s.dashed || s.faint ? 3 : 2,
          markLine: j === 0 && track.lines && track.lines.length ? {
            silent: true, symbol: 'none', animation: false,
            data: track.lines.map(l => ({ xAxis: l.t * 1000, lineStyle: { color: l.color, type: l.type, width: 1.4 },
              label: { show: !!l.label, formatter: l.label.replace(/[{}]/g, ''), color: l.color, fontSize: 10, position: 'insideEndTop' } })),
          } : undefined,
          markArea: j === 0 && track.areas && track.areas.length ? {
            silent: true, itemStyle: { color: 'rgba(255,180,84,0.09)' }, label: { color: C.text, fontSize: 10, position: 'insideBottomLeft' },
            data: track.areas.map(a => [{ name: a.label, xAxis: a.from * 1000 }, { xAxis: a.to * 1000 }]),
          } : undefined,
        });
      });
    });
    const axes = tracks.map((_, i) => i);
    // bars widen an axis of their own accord, which would put them out of line with the line tracks
    const bounds = { min: (from - step / 2) * 1000, max: (to - step / 2) * 1000, containShape: false };
    const window_ = zoom ? { startValue: zoom[0] * 1000, endValue: zoom[1] * 1000 } : { start: 0, end: 100 };
    return {
      useUTC: true, animation: false, backgroundColor: 'transparent',
      title: tracks.map((track, i) => ({ text: track.title, top: TOP + i * (TRACK + GAP) - 22, left: 6, textStyle: { color: C.ink, fontSize: 12, fontWeight: 600 } })),
      grid: tracks.map((_, i) => ({ left: 66, right: 18, top: TOP + i * (TRACK + GAP), height: TRACK })),
      xAxis: tracks.map((_, i) => CC.charts.axis({ type: 'time', gridIndex: i, ...bounds, axisLabel: { show: i === tracks.length - 1, color: C.text, fontSize: 11, hideOverlap: true, formatter: tick } })),
      yAxis: tracks.map((track, i) => CC.charts.axis({ type: 'value', gridIndex: i, splitNumber: 2,
        axisLabel: { color: C.text, fontSize: 10, formatter: v => track.format(v) } })),
      axisPointer: { link: [{ xAxisIndex: 'all' }], lineStyle: { color: C.text } },
      dataZoom: [
        { type: 'inside', xAxisIndex: axes, filterMode: 'none', ...window_ },
        { type: 'slider', xAxisIndex: axes, filterMode: 'none', bottom: 6, height: 20, borderColor: C.grid, textStyle: { color: C.text }, ...window_ },
      ],
      tooltip: CC.charts.tooltip({
        trigger: 'axis',
        formatter: params => {
          if (!params.length) return '';
          const head = new Date(params[0].value[0]).toISOString().slice(0, 16).replace('T', ' ');
          const lines = params.filter(p => p.value[1] !== null && p.value[1] !== undefined)
            .map(p => p.marker + esc(p.seriesName) + ' <b>' + esc(formatOf.get(p.seriesId)(p.value[1])) + '</b>');
          return '<div>' + esc(head) + '</div>' + lines.join('<br>');
        },
      }),
      series,
    };
  }

  CC.charts.timeline = { option, height };
})();
