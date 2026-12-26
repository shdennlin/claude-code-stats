// ---------- helpers ----------
const fmtInt = (n) => Number(n).toLocaleString();
const fmtNum = (n, d=2) => Number(n).toLocaleString(undefined, {minimumFractionDigits:d, maximumFractionDigits:d});
const fmtHMS = (s) => {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s/3600), m = Math.floor((s%3600)/60), sec = s%60;
  return fmtInt(h) + 'h ' + String(m).padStart(2,'0') + 'm ' + String(sec).padStart(2,'0') + 's';
};
const fmtH = (s) => fmtNum(s/3600, 1);
const fmtTok = (n) => n >= 1e9 ? fmtNum(n/1e9, 2)+'B' : n >= 1e6 ? fmtNum(n/1e6, 2)+'M' : n >= 1e3 ? fmtNum(n/1e3, 1)+'k' : fmtInt(n);
const fmtUSD = (n) => '$' + fmtNum(n, 2);

function el(tag, attrs, ...children) {
  const e = document.createElement(tag);
  if (attrs) for (const [k,v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') e.setAttribute('style', v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children) {
    if (c == null) continue;
    e.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return e;
}
function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

function isOmitted(name) {
  if (!state.omitRules.length) return false;
  const lower = name.toLowerCase();
  for (const p of state.omitRules) {
    if (p && lower.indexOf(p.toLowerCase()) !== -1) return true;
  }
  return false;
}

function applyMerge(name) {
  const lower = name.toLowerCase();
  for (const r of state.mergeRules) {
    if (r.pattern && lower.indexOf(r.pattern.toLowerCase()) !== -1) return r.label;
  }
  return name;
}

function totalTokens(t) {
  return t.input + t.output + t.cache_create_5m + t.cache_create_1h + t.cache_read;
}

function fmtTime(iso) {
  if (!iso) return '';
  if (state.displayTz === 'scan') {
    // strip "T" -> space, drop offset for compactness; iso is "YYYY-MM-DDTHH:MM:SS+08:00"
    const m = iso.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})/);
    return m ? (m[1] + ' ' + m[2]) : iso;
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  if (state.displayTz === 'utc') {
    return d.toISOString().replace('T',' ').replace(/\.\d+Z$/, ' UTC');
  }
  // local browser
  const pad = n => String(n).padStart(2,'0');
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes())+':'+pad(d.getSeconds());
}

function isoToDateKey(iso) {
  // get the date the session was bucketed under (scan TZ)
  return iso ? iso.slice(0,10) : '';
}

