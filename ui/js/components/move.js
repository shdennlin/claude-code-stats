// ⚙ → Move history: get a shell command for the chosen projects.
(() => {
  const CC = globalThis.CC;
  const { html, useState, useEffect, useRef } = globalThis.htmPreact || {};
  const ui = CC.ui;

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* not allowed on this page: the old way */ }
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { /* the command stays on screen to select by hand */ }
    area.remove();
    return ok;
  }

  // `choice` is {sources, dest, open, turn}; the merge rules above fill it in and raise `turn`.
  ui.MoveHistory = function MoveHistory({ data, choice, onChange }) {
    const M = CC.select.move;
    const { sources, dest } = choice;
    const [query, setQuery] = useState('');
    const [said, setSaid] = useState('');
    const box = useRef(null);
    useEffect(() => {
      setSaid('');
      if (choice.turn && box.current) box.current.scrollIntoView({ block: 'start' });
    }, [choice.turn]);
    const folders = M.folders(data);
    if (!folders.length) return null;
    const change = patch => { onChange({ ...choice, ...patch }); setSaid(''); };
    const toggle = (path, on) => change({ sources: on ? [...sources, path] : sources.filter(p => p !== path) });
    const shown = folders.filter(f => sources.includes(f.path) || f.path.toLowerCase().includes(query.toLowerCase()));
    const preview = M.command(data, { sources, dest, apply: false });
    const copyAs = async apply => {
      const ok = await copy(M.command(data, { sources, dest, apply }));
      setSaid(!ok ? 'Could not copy: select the command above.' : apply ? 'Copied the command that moves.' : 'Copied the preview command.');
    };
    return html`
      <details class="move" ref=${box} open=${choice.open} onToggle=${e => e.currentTarget.open !== choice.open && onChange({ ...choice, open: e.currentTarget.open })}>
        <summary><h3>Move history</h3></summary>
        <p class="muted small">Merge rules only change this page. This writes a shell command that hands the sessions and memory themselves to another project. Nothing happens until you run it. Afterwards the sessions belong to the destination, here and in <code>claude --resume</code>; new ones you start in a source directory still go to its own history.</p>
        <div class="field"><span>From</span>
          <input type="search" aria-label="Search projects to move" placeholder="Search projects…" value=${query} onInput=${e => setQuery(e.currentTarget.value)} /></div>
        <div class="move-list">${shown.map(f => html`
          <label class="row" key=${f.path}><input type="checkbox" checked=${sources.includes(f.path)} onChange=${e => toggle(f.path, e.currentTarget.checked)} />
            <span class="name">${f.path}</span><span class="muted small">${f.sessions} ${f.sessions === 1 ? 'session' : 'sessions'}</span></label>`)}
          ${!shown.length && html`<div class="muted small">No project matches.</div>`}</div>
        <label class="field"><span>To</span>
          <input list="move-to" placeholder="/path/to/project" value=${dest} onInput=${e => change({ dest: e.currentTarget.value })} /></label>
        <datalist id="move-to">${folders.map(f => html`<option value=${f.path} />`)}</datalist>
        ${preview ? html`<pre class="command">${preview}</pre>
          <div class="controls"><button type="button" onClick=${() => copyAs(false)}>Copy preview command</button>
            <button type="button" onClick=${() => copyAs(true)}>Copy move command (--apply)</button></div>`
          : html`<p class="muted small">Choose at least one other project and a full destination path.</p>`}
        <p class="muted small" role="status">${said}</p>
      </details>`;
  };
})();
