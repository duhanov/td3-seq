// Склеивает src/*.js в device/td3.js. Порядок важен: библиотеки, потом обвязка.
const fs = require('node:fs');
const path = require('node:path');

const ORDER = ['scales.js', 'rhythms.js', 'pattern.js', 'midi.js', 'td3sysex.js', 'max.js'];
const SRC = path.join(__dirname, '..', 'src');
const OUT = path.join(__dirname, '..', 'device', 'td3.js');
// скрипт дорожки PITCH грузит отдельный объект v8ui, поэтому он не склеивается
const VIEW = path.join(__dirname, '..', 'ui', 'td3pitch.js');
const VIEW_OUT = path.join(__dirname, '..', 'device', 'td3pitch.js');

function build() {
  const found = fs.readdirSync(SRC).filter((f) => f.endsWith('.js')).sort();
  const expected = [...ORDER].sort();
  if (found.join() !== expected.join()) {
    throw new Error(`src/ has [${found}], build order lists [${expected}]`);
  }
  const header = '// Собрано из src/ командой "npm run build". Не редактировать.\n';
  const parts = ORDER.map(
    (f) => `// ===== src/${f} =====\n` + fs.readFileSync(path.join(SRC, f), 'utf8')
  );
  return header + '\n' + parts.join('\n');
}

function buildView() {
  const header = '// Копия ui/td3pitch.js, см. "npm run build". Не редактировать.\n';
  return header + fs.readFileSync(VIEW, 'utf8');
}

if (require.main === module) {
  for (const [file, text] of [[OUT, build()], [VIEW_OUT, buildView()]]) {
    fs.writeFileSync(file, text);
    console.log(`built ${path.relative(process.cwd(), file)}`);
  }
}

module.exports = { build, buildView };
