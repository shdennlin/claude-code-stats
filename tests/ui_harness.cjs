// The viewer's sources, assembled the same way build.rs does it, for tests that run them in a vm.
const fs = require('node:fs');
const path = require('node:path');

const UI = path.join(__dirname, '../ui');
const read = name => fs.readFileSync(path.join(UI, name), 'utf8');
const files = () => read('manifest.txt').split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('#'));
const join = ext => files().filter(f => f.endsWith(ext)).map(read).join('');
const scripts = () => files().filter(f => f.endsWith('.js')).map(f => read(f) + '\n;\n').join('');
const html = () => read('index.html')
  .replace('/*__CC_STYLES__*/', () => join('.css'))
  .replace('/*__CC_SCRIPTS__*/', () => scripts());

module.exports = { files, read, scripts, html };
