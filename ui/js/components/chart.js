// The only place ECharts instances are made and disposed.
(() => {
  const CC = globalThis.CC;
  const { html, useEffect, useRef } = globalThis.htmPreact || {};
  CC.ui = CC.ui || {};

  CC.ui.Chart = function Chart({ option, height = 260, onEvent, id }) {
    const node = useRef(null), chart = useRef(null), handlers = useRef({});
    handlers.current = onEvent || {};
    useEffect(() => {
      chart.current = echarts.init(node.current, null, { renderer: 'canvas' });
      const resize = new ResizeObserver(() => chart.current && chart.current.resize());
      resize.observe(node.current);
      return () => {
        resize.disconnect();
        chart.current.dispose();
        chart.current = null;
      };
    }, []);
    useEffect(() => {
      chart.current.setOption(option, true);
      chart.current.resize();
      for (const name of Object.keys(handlers.current)) {
        chart.current.off(name);
        chart.current.on(name, event => handlers.current[name](event, chart.current));
      }
    }, [option, height]);
    return html`<div class="chart" id=${id} ref=${node} style=${{ height: height + 'px' }}></div>`;
  };
})();
