// ---------- When agents work together ----------
// Weekday x local hour, over the whole window (the week filter does not apply: a weekday-hour cell pools every week).
// Built from cc-stats' runs_heat, so the time zone is the one given to --tz. Cells under HEAT_MIN_HOURS are left blank:
// an hour of the day that was worked in once or twice says nothing about when you work.
const HEAT_MIN_HOURS = 2;
const HEAT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
function renderRunsHeat() {
  const box = document.getElementById('runs-heat'), note = document.getElementById('runs-heat-note');
  clear(box);
  const cells = DATA.runs_heat || [];
  if (!cells.length) {
    note.textContent = '— not in this data.json (made by an older cc-stats)';
    return;
  }
  note.textContent = '— average agents working, by when the work started (local time, as set by --tz)';
  const at = new Map(cells.map(c => [c.weekday * 24 + c.hour, c]));
  const shown = cells.filter(c => c.hours >= HEAT_MIN_HOURS);
  const top = shown.reduce((a, c) => Math.max(a, c.avg_parallel), 0) || 1;
  box.append(el('div', {class: 'heat-lab'}), ...Array.from({length: 24}, (_, h) => el('div', {class: 'heat-lab', style: 'justify-content:center'}, h % 3 === 0 ? String(h) : '')));
  HEAT_DAYS.forEach((day, wd) => {
    box.append(el('div', {class: 'heat-lab'}, day));
    for (let h = 0; h < 24; h++) {
      const c = at.get(wd * 24 + h) || {hours: 0, avg_parallel: 0, peak_parallel: 0};
      const cell = el('div', {class: 'heat-cell'});
      if (c.hours >= HEAT_MIN_HOURS) {
        const alpha = 0.08 + 0.92 * Math.min(1, c.avg_parallel / top);
        cell.style.background = 'rgba(124,158,255,' + alpha.toFixed(2) + ')';
        cell.textContent = c.avg_parallel.toFixed(1);   // the number is on the cell itself, not behind a hover
        cell.setAttribute('title', day + ' ' + String(h).padStart(2, '0') + ':00 · avg ' + c.avg_parallel.toFixed(2) + ' agents · peak ' + c.peak_parallel + ' · ' + c.hours.toFixed(1) + ' h');
      } else {
        cell.style.background = 'transparent';
        cell.setAttribute('title', day + ' ' + String(h).padStart(2, '0') + ':00 · too little time to read (' + c.hours.toFixed(1) + ' h)');
      }
      box.append(cell);
    }
  });
}

