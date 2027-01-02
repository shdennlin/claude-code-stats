// The `cc-stats move` command for a choice of projects. A page cannot move files, so it writes the
// command and the reader runs it.
(() => {
  const CC = globalThis.CC || (globalThis.CC = {});
  const trim = path => path.trim().replace(/(.)\/+$/, '$1');
  const absolute = path => /^(\/|~\/)/.test(path);
  const quote = text => "'" + text.replace(/'/g, "'\\''") + "'";
  const folders = data => (data.history ? data.history.folders : []);

  // What a merge rule can move: {sources, dest} when it renames one real path to another or groups what
  // is below one, {why} when a rename has nothing to move, {} otherwise.
  function forRule(data, rule) {
    const from = trim(rule.pattern), dest = trim(rule.label);
    if (!data.history || !absolute(from) || !absolute(dest)) return {};
    const sources = folders(data).map(f => f.path).filter(p => p !== dest && (p === from || p.startsWith(from + '/')));
    return sources.length ? { sources, dest } : from === dest ? {} : { why: 'No sessions to move in this report.' };
  }

  // null while the choice is incomplete.
  function command(data, { sources, dest, apply }) {
    const to = trim(dest);
    const from = sources.filter(p => p !== to);
    if (!from.length || !absolute(to)) return null;
    const { command: program, dir } = data.history;
    const head = [/^[\w./-]+$/.test(program) ? program : quote(program), 'move'];
    if (apply) head.push('--apply');
    if (dir) head.push('--dir', quote(dir));
    return [head.join(' '), ...from.map(quote), quote(to)].join(' \\\n  ');
  }

  CC.select = CC.select || {};
  CC.select.move = { folders, forRule, command };
})();
