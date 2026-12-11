// В src/ нет import/require, поэтому тесты склеивают исходники так же,
// как будет делать сборка, и забирают объекты из общей области видимости.
const fs = require('node:fs');
const path = require('node:path');

const source = ['scales.js', 'pattern.js', 'midi.js']
  .map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8'))
  .join('\n');

const { Scales, Pattern, Midi } = new Function(source + '\nreturn { Scales, Pattern, Midi };')();

// Паттерн из списка шагов; длина = числу шагов.
function patternOf(...steps) {
  return steps.reduce(
    (p, s, i) => Pattern.setStep(p, i, { rest: false, ...s }),
    Pattern.create(steps.length)
  );
}

// Генератор, выдающий заданные значения по кругу.
function sequence(...values) {
  let i = 0;
  return () => values[i++ % values.length];
}

module.exports = { Scales, Pattern, Midi, patternOf, sequence };
