// Click through every control of a generated report and say what worked.
//   node scripts/browser_check.mjs <report.html> --out <dir> --eval scripts/ui_smoke.js
(async () => {
  const frame = () => new Promise(ok => requestAnimationFrame(() => setTimeout(ok, 30)));
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const button = (text, root = document) => $$('button', root).find(b => b.textContent.trim().startsWith(text));
  const click = async el => { el.click(); await frame(); };
  const set = async (el, value, type = 'input') => {
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
    el.dispatchEvent(new Event(type, { bubbles: true }));
    await frame();
  };
  const tab = async name => { CC.state.set({ tab: name }); await frame(); };
  const state = () => CC.state.get();
  const text = () => document.getElementById('app').textContent; // body would include the script
  const checks = {};
  const check = async (name, f) => {
    try { checks[name] = !!(await f()); } catch (e) { checks[name] = 'ERROR ' + e.message; }
  };
  const charts = () => $$('.chart').map(n => echarts.getInstanceByDom(n)).filter(Boolean);

  CC.state.clear();
  await check('date from/to', async () => {
    const [from, to] = $$('.filters input[type=date]');
    await set(from, to.value, 'change');
    return state().from === state().to && state().preset === null;
  });
  await check('quick windows (10)', async () => {
    const select = $('.filters select');
    const keys = $$('option', select).map(o => o.value).filter(Boolean);
    for (const key of keys) await set(select, key, 'change');
    return keys.length === 10 && state().preset === 'all';
  });
  await check('header: range, generated, gap, scan TZ', () => /generated .* gap=\d+m · scan TZ=/.test($('.title').textContent));
  await check('keys 1-6 switch tabs', async () => {
    const seen = [];
    for (let i = 1; i <= 6; i++) {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: String(i), bubbles: true }));
      await frame();
      seen.push(state().tab);
    }
    return seen.join() === CC.state.TABS.join() && location.hash.startsWith('#sessions');
  });

  await tab('now');
  await check('cache hit, in/out, sessions, avg/day, replies', () => ['Cache hit', 'Input / output', 'Sessions', 'Avg / day', 'Replies'].every(t => $('.strip').textContent.includes(t)));
  await check('five KPIs', () => $$('.kpi').length === 5);
  await check('week curve (or spend curve)', () => !!$('#week-curve canvas'));
  if (text().includes('Week limit, hour by hour')) {
    await check('actual / normal quota', async () => { await click(button('Normal quota')); const a = state().burnNorm; await click(button('Actual')); return a && !state().burnNorm; });
    await check('safe-pace line', () => echarts.getInstanceByDom($('#week-curve')).getOption().series.some(s => s.name === 'steady pace to 100%'));
    await check('window estimate and weekly table', () => text().includes('Full week ≈') && text().includes('Week from'));
    await check('account-wide and may-be-low notes', () => text().includes('account-wide') && text().includes('too low'));
  }

  await tab('timeline');
  await check('1h / 3h / 1d steps', async () => {
    for (const step of ['1h', '3h', '1d']) { await click(button(step)); if (!text().includes('step ' + step)) return false; }
    await click(button('Auto'));
    return true;
  });
  await check('zoom and drag, then apply as filter', async () => {
    CC.state.set({ preset: 'all' });
    await frame();
    const chart = echarts.getInstanceByDom($('#timeline-chart'));
    const kinds = chart.getOption().dataZoom.map(z => z.type).join();
    chart.dispatchAction({ type: 'dataZoom', start: 40, end: 60 });
    await frame(); await frame();
    const apply = button('Use this range');
    if (!apply) return false;
    const before = state().from;
    await click(apply);
    return kinds === 'inside,slider' && state().from > before;
  });
  await check('tracks can be switched off', async () => {
    const box = $$('.toggles .check input')[0];
    const count = () => echarts.getInstanceByDom($('#timeline-chart')).getOption().grid.length;
    CC.state.set({ preset: 'all' });
    await frame();
    const n = count();
    await click(box);
    const less = count() === n - 1;
    await click(box);
    return less;
  });
  if (text().includes('Quota')) {
    await check('reset markers', () => echarts.getInstanceByDom($('#timeline-chart')).getOption().series.some(s => s.markLine && s.markLine.data.length));
  }

  await check('every track puts the same moment at the same x', async () => {
    const chart = echarts.getInstanceByDom($('#timeline-chart'));
    for (const step of ['1w', '1d', 'Auto']) {
      await click(button(step));
      const option = echarts.getInstanceByDom($('#timeline-chart')).getOption();
      const at = option.series[0].data[1];
      const moment = (at.value || at)[0];
      const xs = option.grid.map((_, i) => echarts.getInstanceByDom($('#timeline-chart')).convertToPixel({ xAxisIndex: i }, moment));
      if (Math.max(...xs) - Math.min(...xs) > 1) return false;
    }
    return !!chart;
  });
  await check('nothing selected: empty states', async () => {
    const missing = [];
    for (const t of CC.state.TABS) {
      CC.state.set({ tab: t, projects: [] });
      await frame();
      if (!$('#app main .empty')) missing.push(t);
    }
    CC.state.set({ projects: null, tab: 'timeline' });
    await frame();
    return missing.length === 0;
  });

  await tab('rhythm');
  await check('by hour: active, cost, output tokens', async () => {
    for (const label of ['Cost', 'Output tokens', 'Active hours']) await click(button(label, $('.seg')));
    return state().rhythmMetric === 'active' && !!$('#rhythm-calendar canvas');
  });

  await tab('breakdown');
  CC.state.set({ preset: 'all' });
  await frame();
  await check('nine dimensions, every measure', async () => {
    let seen = 0;
    for (const [dim] of CC.select.breakdown.DIMENSIONS) {
      for (const metric of CC.select.breakdown.metricsFor(dim)) { CC.state.set({ dim, metric, picks: [] }); await frame(); seen++; }
    }
    CC.state.set({ dim: 'project', metric: 'cost' });
    await frame();
    return seen === 21;
  });
  await check('compare up to 4', async () => {
    const boxes = $$('.rank input').slice(0, 5);
    for (const b of boxes) await click(b);
    const n = state().picks.length;
    CC.state.set({ picks: [] });
    await frame();
    return n === Math.min(4, boxes.length);
  });
  await check('compare off hides changes', async () => {
    // from the second day with data, so the period before holds at least the first
    const days = [...new Set(DATA.session_days.map(r => r.date))].sort();
    CC.state.set({ preset: null, from: days[1], to: DATA.summary.latest, compare: true, picks: [] });
    await frame();
    const shown = $$('.rank .delta').some(n => n.textContent !== '—');
    CC.state.set({ compare: false });
    await frame();
    const hidden = $$('.rank .delta').every(n => n.textContent === '—');
    await tab('now');
    const gone = !text().includes('Biggest changes from the previous period');
    await tab('breakdown');
    CC.state.set({ compare: true, preset: 'all' });
    await frame();
    return shown && hidden && gone;
  });
  await check('summed hours are labelled', async () => {
    CC.state.set({ dim: 'project', metric: 'time', picks: [] });
    await frame();
    const ok = text().includes('Active time (sum)') && text().includes(CC.select.breakdown.SUM_NOTE);
    CC.state.set({ metric: 'cost' });
    await frame();
    return ok;
  });
  await check('full table', async () => { await click(button('Show', $$('.card').pop())); return !!$('table'); });
  await check('average basis and its explanation', async () => {
    const select = $$('select').find(s => [...s.options].some(o => o.value === 'filter_weekdays'));
    await set(select, 'filter_weekdays', 'change');
    const ok = state().avgBasis === 'filter_weekdays' && text().includes('every Mon–Fri in the date range');
    await set(select, 'active_days', 'change');
    return ok;
  });
  await check('project columns toggle', async () => {
    const before = $$('table th').length;
    const union = $$('.toggles .check').find(l => l.textContent.trim() === 'Union');
    await click($('input', union));
    return $$('table th').length === before + 1;
  });
  await check('project table sort', async () => { await click(button('Cost', $('table thead'))); return state().projSort.key === 'cost'; });
  await check('column hints', () => $$('table th[title]').length > 5);
  await check('column resize', async () => {
    const handle = $('table th .resize');
    handle.dispatchEvent(new PointerEvent('pointerdown', { clientX: 100, bubbles: true }));
    document.dispatchEvent(new PointerEvent('pointerup', { clientX: 180, bubbles: true }));
    await frame();
    return Object.keys(state().projColWidths).length > 0;
  });
  await check('project drill-down', async () => {
    await click($('table tbody tr.clickable'));
    const t = $('tr.detail');
    return t && ['By hour of day', 'By weekday', 'Top skills', 'Top tools', 'Sessions'].every(h => t.textContent.includes(h));
  });

  await tab('sessions');
  await check('session search', async () => {
    const box = $('input[type=search]');
    await set(box, 'zzzz-no-such-session');
    const none = text().includes('No sessions match');
    await set(box, '');
    return none;
  });
  await check('session page size and columns', async () => {
    const select = $$('select').find(s => [...s.options].some(o => o.value === '200'));
    await set(select, '50', 'change');
    const sized = $$('table tbody tr').length <= 50;
    const before = $$('table th').length;
    await click($('input', $$('.toggles .check').find(l => l.textContent.trim() === 'Tokens')));
    return sized && $$('table th').length === before + 1;
  });

  if (text().includes('Runs & outcomes')) {
    await tab('runs');
    await check('runs: group, min runs, charts, min per week, plain', async () => {
      await click(button('By skill')); const skill = state().runsGroup === 'skill'; await click(button('By trigger'));
      const [min, top, week] = $$('input[type=number]');
      await set(min, '1', 'change'); await set(top, '2', 'change'); await set(week, '1', 'change');
      const plain = $$('.check').find(l => l.textContent.includes('plain prompts'));
      await click($('input', plain));
      return skill && state().runsMin === 1 && state().runsTop === 2 && state().runsMinWeek === 1 && state().runsPlain;
    });
    await check('runs: dot charts, triggers table, notes', () => $$('.multiples .chart').length > 0 && !!$('table') && text().includes('Run time comes from'));
    await check('runs: pin a trigger', async () => { await click($('table tbody tr.clickable')); return !!state().runsPinned; });
    await check('runs: heat grid', () => !!$('.heat') || text().includes('When agents work together') === false);
    await check('runs: subagents toggle', async () => {
      const label = $$('.check').find(l => l.textContent.includes('Count sub-agents'));
      if ($('input', label).disabled) return true;
      await click($('input', label));
      const off = state().runsSubagents === false;
      await click($('input', label));
      return off;
    });
    if (button('merged PRs')) await check('runs: outcome measure', async () => { await click(button('commits', $$('.card').find(c => c.textContent.includes('What landed')))); return state().runsOutcome === 'commits'; });
  }

  await tab('now');
  await check('project picker: search, one, none, all', async () => {
    await click(button('Projects:'));
    const boxes = $$('.picker-list input');
    const all = CC.filters.make(DATA, { ...state(), projects: null });
    checks['picker lists every project, idle ones too'] = boxes.length === CC.select.breakdown.projectChoices(DATA, all).length
      && $('.picker-panel').textContent.includes(CC.select.breakdown.SUM_NOTE);
    await click(boxes[0]);
    const one = Array.isArray(state().projects);
    await click(button('Clear', $('.picker-panel')));
    const none = state().projects.length === 0 && !!$('.kpi');
    await click(button('Select all', $('.picker-panel')));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await frame();
    return one && none && state().projects === null && !$('.picker-panel');
  });
  await check('display time zone (3)', async () => {
    await click($('[aria-label=Settings]'));
    const select = $('.drawer select');
    for (const v of ['local', 'utc']) await set(select, v, 'change');
    const ok = state().displayTz === 'utc' && select.options.length === 3 && $('.drawer').textContent.includes('always bucketed in the scan TZ');
    await set(select, 'scan', 'change');
    return ok;
  });
  const names = () => CC.select.breakdown.rank({ ...DATA }, CC.state.filter(), 'project', 'time').map(r => r.key);
  await check('merge rule add and remove', async () => {
    const [pattern, label] = $$('.drawer input');
    const before = names().length;
    await set(pattern, '/'); await set(label, 'everything');
    await click(button('Add', $('.drawer')));
    const merged = names().join() === 'everything';
    await click(button('Remove', $('.drawer')));
    return merged && names().length === before;
  });
  await check('merge rule lists what it groups', async () => {
    CC.state.set({ mergeRules: [{ pattern: '/', label: 'everything' }] });
    await frame();
    const group = $('.rule .group');
    await click($('summary', group));
    const size = CC.filters.groups(DATA, state().mergeRules, [])[0].projects.length;
    const ok = group.open && $$('.row', group).length === size && $('summary', group).textContent.startsWith('Groups ' + size + ' project');
    CC.state.set({ mergeRules: [] });
    await frame();
    return ok;
  });
  await check('omit rule add and remove', async () => {
    const omit = $$('.drawer input')[2];
    const before = names().length;
    await set(omit, names()[0]);
    await click($$('.drawer button').filter(b => b.textContent.trim() === 'Add')[1]);
    const less = names().length < before;
    await click(button('Remove', $('.drawer')));
    return less && names().length === before;
  });
  if ($('.move')) { // only when the report knows the real folders
    await check('move history: Move… on a rename rule fills in the command', async () => {
      const [from, to] = CC.select.move.folders(DATA).map(f => f.path);
      const rule = { pattern: from, label: to };
      CC.state.set({ mergeRules: [{ pattern: '/gone', label: to }, { pattern: from, label: from }, rule] });
      await frame();
      const offers = $$('.drawer button').filter(b => b.textContent.trim() === 'Move…');
      const why = $$('.rule')[0].textContent.includes('No sessions to move');
      await click(offers[0]);
      const text = $('.move .command').textContent;
      CC.state.set({ mergeRules: [] });
      await frame();
      return offers.length === 1 && why && $('.move').open && text === CC.select.move.command(DATA, { ...CC.select.move.forRule(DATA, rule), apply: false });
    });
    await check('move history: choosing by hand, and nothing to copy until complete', async () => {
      for (const box of $$('.move input:checked')) await click(box);
      const empty = !$('.move .command');
      await click($('.move input[type=checkbox]'));
      await set($('.move input[list]'), '/somewhere/else');
      return empty && $('.move .command').textContent.endsWith("'/somewhere/else'");
    });
  }
  await check('export filtered JSON', async () => {
    let name = null;
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { name = this.download; };
    await click(button('Export filtered JSON'));
    HTMLAnchorElement.prototype.click = original;
    return /^cc-stats-filtered-.*\.json$/.test(name);
  });
  await check('reset filters', async () => {
    CC.state.set({ omitRules: ['x'], preset: '7d' });
    await click(button('Reset filters'));
    return !state().omitRules.length && state().preset === '3m';
  });
  await check('Escape closes settings', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await frame();
    return !$('.drawer');
  });
  await check('clear saved state', () => { CC.state.clear(); return localStorage.getItem('cc-stats-v1') === null && !!button !== null; });
  // names from transcripts must never become elements, in the page or in a chart tooltip
  await check('markup in names stays text', async () => {
    for (const t of CC.state.TABS) {
      await tab(t);
      for (const chart of charts()) {
        for (let i = 0; i < 3; i++) chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: i });
      }
      await frame();
    }
    return !$('img') && !$('#app script');
  });
  CC.state.clear();
  return { total: Object.keys(checks).length, failed: Object.entries(checks).filter(([, v]) => v !== true), passed: Object.keys(checks).filter(k => checks[k] === true) };
})()
