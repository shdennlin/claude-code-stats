// One colour per measure, the same in every chart.
(() => {
  const CC = globalThis.CC || (globalThis.CC = {});
  const COLORS = {
    cost: '#f5a35d', tokens: '#4fc3d9', union: '#7c9eff', time: '#7c9eff', sum: '#7c9eff', messages: '#c77dba',
    agentMain: '#a978ff', agentSub: '#d2b8ff', parallel: '#5dd39e', merges: '#d9c24f',
    week: '#ff6b6b', h5: '#4dd0e1', fable: '#ffb454', muted: '#8b93a7', grid: '#242938', text: '#8b93a7', ink: '#e6e9f2',
    panel: '#171a23', series: ['#7c9eff', '#a978ff', '#5dd39e', '#f5a35d'],
  };
  const RESETS = {
    scheduled: { label: 'weekly reset', color: '#ff6b6b', type: 'solid' },
    extra: { label: 'extra reset', color: '#4dd0e1', type: 'dashed' },
    fable: { label: 'Fable reset', color: '#ffb454', type: 'dotted' },
    unknown: { label: 'week dropped', color: '#8b93a7', type: 'dotted' },
  };
  const esc = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const axis = extra => ({
    axisLine: { lineStyle: { color: COLORS.grid } }, axisTick: { show: false },
    axisLabel: { color: COLORS.text, fontSize: 11 }, splitLine: { lineStyle: { color: COLORS.grid } }, ...extra,
  });
  const tooltip = extra => ({
    confine: true, backgroundColor: COLORS.panel, borderColor: COLORS.grid,
    textStyle: { color: COLORS.ink, fontSize: 12 }, ...extra,
  });
  CC.charts = { COLORS, RESETS, esc, axis, tooltip, color: metric => COLORS[metric] || COLORS.muted };
})();
