// Прогоняет собранный файл в отдельном контексте с подменёнными outlet/error,
// как это выглядит для объекта v8. В настоящем Max это не проверяется.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { build } = require('../scripts/build');

function load() {
  const sent = [];
  const errors = [];
  const max = vm.createContext({
    outlet: (n, ...args) => sent.push([n, JSON.parse(JSON.stringify(args.flat()))]),
    error: (msg) => errors.push(msg),
    post: () => {},
  });
  vm.runInContext(build(), max);
  // Отправляет сообщение и возвращает то, что вышло из outlet'ов.
  const send = (name, ...args) => {
    sent.length = 0;
    max[name](...args);
    const table = sent.filter(([n]) => n === 0).map(([, row]) => row);
    const length = sent.filter(([n]) => n === 1).map(([, v]) => v[0])[0];
    return { table, length, sent: sent.slice() };
  };
  return { max, send, errors };
}

const silent = (step) => [step, -1, 0, 0];

test('loading outputs nothing and declares inlets/outlets', () => {
  const { max } = load();
  assert.deepStrictEqual([max.inlets, max.outlets], [1, 2]);
});

test('bang outputs the length first, then 16 rows', () => {
  const { send, errors } = load();
  const { sent, table, length } = send('bang');
  assert.strictEqual(sent[0][0], 1);
  assert.strictEqual(length, 16);
  assert.deepStrictEqual(table, Array.from({ length: 16 }, (_, i) => silent(i + 1)));
  assert.deepStrictEqual(errors, []);
});

test('setstep uses steps 1..16 and keeps earlier edits', () => {
  const { send, errors } = load();
  send('setstep', 1, 'note', 0, 'rest', 0, 'slide', 1);
  const { table } = send('setstep', 2, 'note', 7, 'rest', 0, 'accent', 1);
  assert.deepStrictEqual(table[0], [1, 36, 80, 132]);
  assert.deepStrictEqual(table[1], [2, 43, 120, 60]);
  assert.deepStrictEqual(table[2], silent(3));
  assert.deepStrictEqual(errors, []);
});

test('setlength hides steps beyond the length', () => {
  const { send } = load();
  send('setstep', 5, 'rest', 0);
  const short = send('setlength', 4);
  assert.strictEqual(short.length, 4);
  assert.deepStrictEqual(short.table[4], silent(5));
  assert.deepStrictEqual(send('setlength', 8).table[4], [5, 36, 80, 60]);
});

test('clear silences every step', () => {
  const { send } = load();
  send('setstep', 1, 'rest', 0);
  assert.deepStrictEqual(send('clear').table[0], silent(1));
});

test('randomize accepts density pairs', () => {
  const { send, errors } = load();
  const { table } = send('randomize', 'density', 1, 'tieProb', 0,
    'accentProb', 1, 'slideProb', 0);
  assert.ok(table.every(([, note, velocity]) => note >= 24 && velocity === 120));
  send('randomize');
  assert.deepStrictEqual(errors, []);
});

test('config changes the output and is kept', () => {
  const { send, errors } = load();
  send('setstep', 1, 'rest', 0);
  assert.deepStrictEqual(send('config', 'baseNote', 48, 'gate', 0.25).table[0], [1, 48, 80, 30]);
  assert.deepStrictEqual(send('config', 'normalVelocity', 70).table[0], [1, 48, 70, 30]);
  send('config', 'samePitchSlide', 'retrigger', 'loop', 0);
  assert.deepStrictEqual(errors, []);
});

test('bad commands report an error, output nothing and keep state', () => {
  const { send, errors } = load();
  send('setstep', 1, 'rest', 0);
  const good = send('bang').table;
  const bad = [
    ['setstep', 0, 'rest', 0], ['setstep', 17, 'rest', 0], ['setstep', 1.5, 'rest', 0],
    ['setstep', 'x', 'rest', 0], ['setstep', 1], ['setstep', 1, 'note'],
    ['setstep', 1, 'note', 99], ['setstep', 1, 'nope', 1], ['setlength', 0], ['setlength'],
    ['randomize', 'accentProb'], ['randomize', 'accentProb', 5], ['randomize', 'random', 1],
    ['mutate', 'amount', 5], ['config', 'rootWeight', 0],
    ['config', 'gate', 5], ['config', 'gate', 0.05], ['config', 'stepLength', 60],
    ['config', 'nope', 1],
  ];
  for (const message of bad) {
    errors.length = 0;
    assert.deepStrictEqual(send(...message).sent, [], message.join(' '));
    assert.strictEqual(errors.length, 1, message.join(' '));
  }
  assert.deepStrictEqual(send('bang').table, good);
});
