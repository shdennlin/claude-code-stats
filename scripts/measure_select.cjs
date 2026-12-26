#!/usr/bin/env node
// Old and new "parallelism" and "avg per day" on a real data.json. Prints ratios and counts only.
// usage: node scripts/measure_select.cjs <data.json>
const fs = require('node:fs');
const { load } = require('../tests/select_harness.cjs');
const CC = load();
const data = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const { earliest, latest } = data.summary;
const all = CC.filters.make(data, { from: earliest, to: latest });
const t = CC.select.time.totals(data, all);
const union = data.daily.reduce((s, d) => s + d.active_sec_union, 0);
console.log(`all projects: avg/day old ${(t.sumSec / 3600 / all.days).toFixed(2)} h, new ${(t.avgPerDaySec / 3600).toFixed(2)} h`);
// the old card divided one project's time by the wall-clock union of every project
const names = [...new Set(data.session_days.map(r => r.project))];
let below = 0, checked = 0, ratios = [];
for (const name of names) {
  const one = CC.select.time.totals(data, CC.filters.make(data, { from: earliest, to: latest, projects: [name] }));
  if (!one.unionSec) continue;
  checked++;
  if (one.sumSec / union < 1) below++;
  ratios.push(one.parallel);
}
ratios.sort((a, b) => a - b);
console.log(`single project parallelism: old below 1.0 for ${below} of ${checked} projects; new median ${ratios[ratios.length >> 1].toFixed(2)}, min ${ratios[0].toFixed(2)}`);
