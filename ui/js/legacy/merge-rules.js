// ---------- merge rules ----------
function addMergeRule() {
  const pat = document.getElementById('merge-pattern').value.trim();
  const lab = document.getElementById('merge-label').value.trim() || pat;
  if (!pat) return;
  state.mergeRules.push({pattern: pat, label: lab});
  document.getElementById('merge-pattern').value = '';
  document.getElementById('merge-label').value = '';
  renderMergeList();
  rebuild();
}

function removeMergeRule(idx) {
  state.mergeRules.splice(idx, 1);
  renderMergeList();
  rebuild();
}

function renderMergeList() {
  const list = document.getElementById('merge-list');
  clear(list);
  state.mergeRules.forEach((r, i) => {
    const pill = el('div', {class:'rule-pill'},
      el('span', null,
        el('span', {class:'muted'}, 'match '),
        r.pattern,
        el('span', {class:'muted'}, ' → '),
        r.label,
      ),
      el('button', {onclick: () => removeMergeRule(i)}, '×')
    );
    list.appendChild(pill);
  });
}

function addOmitRule() {
  const pat = document.getElementById('omit-pattern').value.trim();
  if (!pat) return;
  state.omitRules.push(pat);
  document.getElementById('omit-pattern').value = '';
  renderOmitList();
  rebuild();
}

function removeOmitRule(idx) {
  state.omitRules.splice(idx, 1);
  renderOmitList();
  rebuild();
}

function renderOmitList() {
  const list = document.getElementById('omit-list');
  if (!list) return;
  clear(list);
  state.omitRules.forEach((p, i) => {
    const pill = el('div', {class:'rule-pill'},
      el('span', null,
        el('span', {class:'muted'}, 'omit '),
        p,
      ),
      el('button', {onclick: () => removeOmitRule(i)}, '×')
    );
    list.appendChild(pill);
  });
}

