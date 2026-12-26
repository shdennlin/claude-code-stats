#!/usr/bin/env node
// Open a generated report in headless Chrome over CDP: screenshot it, collect errors and
// dialogs, list any network request it makes, and time how long it takes to be ready.
//
//   node scripts/browser_check.mjs <report.html> --out <dir> [--widths 1440,900]
//        [--hashes '#now,#timeline'] [--eval <script.js>]
//
// No dependencies: needs Node 22+ and Google Chrome. CHROME overrides the binary path.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const report = args[0];
if (!report || report.startsWith('--')) {
  console.error('usage: browser_check.mjs <report.html> --out <dir> [--widths 1440,900] [--hashes a,b] [--eval file]');
  process.exit(2);
}
const out = resolve(opt('--out', 'out/browser'));
const widths = opt('--widths', '1440').split(',').map(Number);
const hashes = opt('--hashes', '').split(',');
const script = opt('--eval', null);
const chrome = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
mkdirSync(out, { recursive: true });

const profile = mkdtempSync(join(tmpdir(), 'cc-stats-chrome-'));
const child = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars=false', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });

  let id = 0;
  const pending = new Map();
  const listeners = [];
  const send = (method, params = {}) => new Promise((ok, fail) => {
    pending.set(++id, { ok, fail });
    ws.send(JSON.stringify({ id, method, params }));
  });
  ws.onmessage = event => {
    const m = JSON.parse(event.data);
    if (m.id) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      return m.error ? p.fail(new Error(m.error.message)) : p.ok(m.result);
    }
    listeners.forEach(f => f(m));
  };

  const result = { errors: [], dialogs: [], requests: [], pages: [] };
  listeners.push(m => {
    const p = m.params;
    if (m.method === 'Runtime.exceptionThrown') {
      result.errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
    } else if (m.method === 'Runtime.consoleAPICalled' && p.type === 'error') {
      result.errors.push(p.args.map(a => a.value ?? a.description).join(' '));
    } else if (m.method === 'Log.entryAdded' && p.entry.level === 'error') {
      result.errors.push(p.entry.text);
    } else if (m.method === 'Page.javascriptDialogOpening') {
      result.dialogs.push(p.message);
      send('Page.handleJavaScriptDialog', { accept: false });
    } else if (m.method === 'Network.requestWillBeSent' && !/^(file|data|blob|about):/.test(p.request.url)) {
      result.requests.push(p.request.url);
    }
  });
  for (const d of ['Page', 'Runtime', 'Log', 'Network']) await send(`${d}.enable`);

  const evaluate = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };

  for (const width of widths) {
    for (const hash of hashes) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await send('Page.navigate', { url: 'about:blank' });
      const loaded = new Promise(ok => {
        const f = m => { if (m.method === 'Page.loadEventFired') { listeners.splice(listeners.indexOf(f), 1); ok(); } };
        listeners.push(f);
      });
      await send('Page.navigate', { url: pathToFileURL(resolve(report)).href + hash });
      await loaded;
      // CC_READY is marked by the app once its data is decoded and the first view drawn.
      const readyMs = await evaluate(`new Promise(ok => {
        const t0 = performance.now();
        const poll = () => {
          const m = performance.getEntriesByName('CC_READY')[0];
          if (m) return ok(m.startTime);
          const nav = performance.getEntriesByType('navigation')[0];
          if ((!window.CC && nav.loadEventEnd) || performance.now() - t0 > 30000) return ok(nav.loadEventEnd);
          setTimeout(poll, 20);
        };
        poll();
      })`);
      await sleep(600);
      const page = { width, hash, readyMs: Math.round(readyMs) };
      page.scrollWidth = await evaluate('document.documentElement.scrollWidth');
      page.scrollHeight = await evaluate('document.documentElement.scrollHeight');
      if (script) page.eval = await evaluate(readFileSync(script, 'utf8'));
      const shot = await send('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height: Math.min(page.scrollHeight, 6000), scale: 1 },
      });
      page.screenshot = join(out, `${width}-${hash.replace(/\W+/g, '') || 'page'}.png`);
      writeFileSync(page.screenshot, Buffer.from(shot.data, 'base64'));
      result.pages.push(page);
    }
  }
  ws.close();
  console.log(JSON.stringify(result, null, 2));
  writeFileSync(join(out, 'result.json'), JSON.stringify(result, null, 2));
}

try {
  await main();
} finally {
  child.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
