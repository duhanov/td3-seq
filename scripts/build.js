// Склеивает src/*.js в device/td3.js. Порядок важен: библиотеки, потом обвязка.
const fs = require('node:fs');
const path = require('node:path');

const ORDER = ['pattern.js', 'midi.js', 'td3sysex.js', 'max.js'];
const SRC = path.join(__dirname, '..', 'src');
const OUT = path.join(__dirname, '..', 'device', 'td3.js');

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

if (require.main === module) {
  fs.writeFileSync(OUT, build());
  console.log(`built ${path.relative(process.cwd(), OUT)}`);
}

module.exports = { build };
