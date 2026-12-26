// Loads the pure selector modules (no DOM) into a vm context.
const vm = require('node:vm');
const assert = require('node:assert/strict');
const ui = require('./ui_harness.cjs');

function load() {
  const context = vm.createContext({ console });
  for (const file of ui.files().filter(f => /^js\/(core\/(format|filters)|select\/)/.test(f))) {
    vm.runInContext(ui.read(file), context, { filename: file });
  }
  return context.CC;
}
// results come from another realm: compare them as plain JSON
const same = (a, b, message = 'same JSON') => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b, message);

const tokens = (input = 0, output = 0) => ({ input, output, cache_create_5m: 0, cache_create_1h: 0, cache_read: 0, iterations: 1 });
const hours = values => Array.from({ length: 24 }, (_, i) => values[i] || 0);

// One session-day: `at` maps hour -> active seconds; cost and tokens go in the same hours.
function day(date, project, session, at, extra = {}) {
  const active = Object.values(at).reduce((a, b) => a + b, 0);
  const cost = extra.cost ?? active / 3600;
  const share = v => hours(Object.fromEntries(Object.entries(at).map(([h, s]) => [h, v * s / (active || 1)])));
  return { date, project, session_id: session, file: `${project}/${session}`, title: session,
    start: `${date}T09:00:00+08:00`, end: `${date}T12:00:00+08:00`, active_sec: active, total_sec: active,
    messages: 4, replies: 2, cost_usd: cost, unattributed_usd: 0, tokens: tokens(cost * 100, cost * 10),
    models: ['claude-opus-5'], by_hour: hours(at), by_hour_cost: share(cost), by_hour_tokens: share(cost * 110),
    by_hour_output: share(cost * 10), by_weekday: [0, 0, 0, 0, 0, 0, 0],
    by_model: { 'claude-opus-5': { messages: 2, cost_usd: cost, tokens: tokens(cost * 100, cost * 10) } },
    by_tool: { Read: 2 }, by_mcp_server: {}, by_content_type: { text: 3 }, by_stop_reason: { end_turn: 2 },
    by_branch: { main: { active_sec: active, messages: 4, cost_usd: cost, tokens: tokens(cost * 100, cost * 10) } },
    by_skill: { sk: 1 }, by_skill_usage: { sk: { messages: 1, cost_usd: cost / 2, tokens: cost * 55 } },
    ...extra };
}

// [hour, hour] -> the minute intervals `activity` holds
const span = (a, b) => [a * 60, b * 60];

function data(sessionDays, activity, extra = {}) {
  return { summary: { earliest: '2026-10-01', latest: '2026-10-21', scan_from: null, generated_at: '2026-10-22 12:00:00',
      tz_offset: '+08:00', tz_offsets: [[0, 28800]], default_window_days: 90 },
    session_days: sessionDays, activity, agent_activity: [], landed_daily: [], daily: [], projects: [], runs: [],
    runs_git: { enabled: true }, ...extra };
}

module.exports = { load, same, assert, day, data, span, tokens };
