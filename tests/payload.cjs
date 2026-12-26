// The viewer's own decoder, run on a real report, must give back exactly what data.json holds.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const ui = require('./ui_harness.cjs');

const root = path.join(__dirname, '..');
const bin = path.join(root, process.env.CC_STATS_BIN || 'target/debug/cc-stats');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-stats-payload-'));

(async () => {
  execFileSync('python3', [path.join(root, 'tests/fixtures/make_fixture.py'), path.join(tmp, 'projects')]);
  execFileSync(bin, ['--no-quota', '--no-git', '--all', '--tz', '+08:00',
    '--dir', path.join(tmp, 'projects'), '--out', path.join(tmp, 'out')], { stdio: 'ignore' });
  const data = JSON.parse(fs.readFileSync(path.join(tmp, 'out/data.json'), 'utf8'));
  const html = fs.readFileSync(path.join(tmp, 'out/report.html'), 'utf8');
  // the report is one file: nothing may be fetched when it is opened
  for (const external of [/<script[^>]*\ssrc=/i, /<link[^>]*href=["']?https?:/i, /https:\/\/cdn/i, /@import\s+url/i]) {
    assert.doesNotMatch(html, external);
  }
  // the vendored libraries load as plain scripts and define their globals
  const vendor = vm.createContext({});
  vendor.self = vendor.window = vendor;
  for (const file of ui.files().filter(f => f.startsWith('vendor/'))) vm.runInContext(ui.read(file), vendor);
  assert.equal(typeof vendor.echarts.init, 'function');
  assert.equal(typeof vendor.htmPreact.html, 'function');

  const payload = html.match(/const PAYLOAD = "([^"]*)";/)[1];
  assert.match(payload, /^[A-Za-z0-9+/]+=*$/, 'the payload is plain base64');

  const context = vm.createContext({ atob, Blob, Response, DecompressionStream, Uint8Array });
  vm.runInContext(ui.read('js/core/payload.js'), context);
  const raw = await context.CC.payload.inflate(payload);
  assert.ok(raw.strings.length > 0, 'repeated strings are interned');
  assert.equal(typeof raw.session_days[0].project, 'number');
  assert.ok(!('sessions' in raw), 'the viewer uses session_days only');
  const decoded = context.CC.payload.decode(raw);
  delete data.sessions;
  // compare as plain JSON: the vm context has its own Object prototype
  assert.deepStrictEqual(JSON.parse(JSON.stringify(decoded)), data);
  console.log('payload: ok');
})().finally(() => fs.rmSync(tmp, { recursive: true, force: true })).catch(e => {
  console.error(e);
  process.exitCode = 1;
});
