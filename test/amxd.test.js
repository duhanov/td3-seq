// Проверяет сгенерированный девайс и связку "интерфейс <-> скрипт" на
// упрощённой имитации Max: объекты интерфейса и провода берутся из самого патча.
// Настоящий Max здесь не запускается.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { build, buildView } = require('../scripts/build');
const { openView } = require('./view-harness');
const { buildPatcher, buildAmxd } = require('../scripts/device');

const patcher = buildPatcher();
const boxes = new Map(patcher.boxes.map(({ box }) => [box.id, box]));
const lines = patcher.lines.map((l) => l.patchline);
const controls = [...boxes.values()].filter((b) => b.parameter_enable === 1);
const stored = controls.filter((b) => b.saved_attribute_attributes.valueof.parameter_invisible === 1);
const targets = (id, outlet = 0) => lines
  .filter((l) => l.source[0] === id && l.source[1] === outlet)
  .map((l) => ({ box: boxes.get(l.destination[0]), inlet: l.destination[1] }));

// saved - значения из "Live-сета"; без них берутся начальные значения параметров.
function openDevice(saved) {
  const values = new Map(stored.map((b) => [
    b.varname,
    saved ? saved.get(b.varname) : b.saved_attribute_attributes.valueof.parameter_initial[0],
  ]));
  const table = new Map();
  const errors = [];
  let length;
  const context = {
    outlet: (n, ...args) => {
      const list = args.flat();
      if (n === 1) length = list[0];
      else table.set(list[0], list.slice(1).join(' '));
    },
    error: (msg) => errors.push(msg),
    post: () => {},
  };
  const max = vm.createContext(context);

  // значение из объекта интерфейса идёт по проводу в prepend и дальше в v8
  function output(name) {
    const box = controls.find((b) => b.varname === name);
    for (const { box: prepend } of targets(box.id)) {
      const [, selector, arg] = prepend.text.split(' ');
      max[selector](arg, values.get(name));
    }
  }
  // live.step: хранит только то, что ему прислали
  const lanes = { gates: Array(16).fill(0), octaves: Array(16).fill(0) };
  // дорожка PITCH - настоящий скрипт v8ui, её выход идёт в "prepend bars"
  const view = openView(buildView(), (values) => max.bars(...values));
  const gates = lanes.gates;
  const inactive = new Set();
  context.patcher = {
    getnamed: (name) => (name === 'pitch' ? {
      message: (selector, ...args) => view.send(selector, ...args),
    } : lanes[name] ? {
      message: (selector, ...args) => {
        if (selector === 'extra1') lanes[name].splice(args[0] - 1, args.length - 1, ...args.slice(1));
        else if (selector !== 'nstep') assert.fail(`unexpected message ${selector} to ${name}`);
      },
    } : values.has(name) ? {
      message: (selector, value) => {
        if (selector === 'set') values.set(name, value);
        else if (selector === 'active') inactive[value ? 'delete' : 'add'](name);
        else if (selector === 'outputvalue') output(name);
        else assert.fail(`unexpected message ${selector} to ${name}`);
      },
    } : null),
  };
  vm.runInContext(build(), max);

  return {
    max, values, table, errors, gates, inactive, view, octaves: lanes.octaves,
    get bars() { return view.notes().map((n) => n + 1); },
    // правка мышью по столбику: значение = нота + 1
    drag(step, value) {
      view.click(step, value);
    },
    shift(step, value) {
      lanes.octaves[step - 1] = value;
      max.octaves(...lanes.octaves);
    },
    paint(step, value) {
      gates[step - 1] = value;
      max.gates(...gates);
    },
    get length() { return length; },
    click(name, value) { values.set(name, value); output(name); },
    rows: () => Array.from({ length: 16 }, (_, i) => table.get(i + 1)),
  };
}

test('amxd container matches the Live template layout', () => {
  const file = buildAmxd();
  assert.strictEqual(file.toString('latin1', 0, 4), 'ampf');
  assert.strictEqual(file.toString('latin1', 8, 12), 'mmmm');
  assert.strictEqual(file.toString('latin1', 24, 28), 'ptch');
  assert.strictEqual(file.readUInt32LE(28), file.length - 32);
  assert.strictEqual(file[file.length - 1], 0);
  JSON.parse(file.toString('utf8', 32, file.length - 1));
});

test('every patch cord joins existing inlets and outlets', () => {
  assert.strictEqual(boxes.size, patcher.boxes.length);
  for (const { source, destination } of lines) {
    assert.ok(source[1] < boxes.get(source[0]).numoutlets, `outlet ${source}`);
    assert.ok(destination[1] < boxes.get(destination[0]).numinlets, `inlet ${destination}`);
  }
});

test('names are unique, 97 stored controls, UI fits the device view', () => {
  const names = controls.map((b) => b.varname);
  assert.strictEqual(new Set(names).size, names.length);
  assert.strictEqual(stored.length, 16 * 6 + 1);
  assert.strictEqual(Object.keys(patcher.parameters).length, controls.length);
  for (const box of boxes.values()) {
    if (!box.presentation) continue;
    const [x, y, w, h] = box.presentation_rect;
    assert.ok(x >= 0 && y >= 0 && x + w <= patcher.devicewidth && y + h <= 169, box.id);
  }
});

test('a fresh device is silent and 16 steps long', () => {
  const d = openDevice();
  d.max.sync();
  assert.strictEqual(d.length, 16);
  assert.ok(d.rows().every((row) => row === '-1 0 0'));
  assert.deepStrictEqual(d.errors, []);
});

test('clicking controls changes the step table', () => {
  const d = openDevice();
  d.click('note_1', 7);
  d.click('rest_1', 0);
  d.click('accent_1', 1);
  assert.strictEqual(d.table.get(1), '43 120 60');
  d.click('oct_1', 2);
  assert.strictEqual(d.table.get(1), '55 120 60');
  d.click('oct_1', 0);
  assert.strictEqual(d.table.get(1), '31 120 60');
  d.click('pattern_length', 4);
  assert.strictEqual(d.length, 4);
  assert.deepStrictEqual(d.errors, []);
});

test('choosing a note on a rest step keeps the octave shown in the UI', () => {
  const d = openDevice();
  d.click('oct_1', 0);
  d.click('note_1', 5);
  d.click('rest_1', 0);
  assert.strictEqual(d.table.get(1), '29 80 60');
});

test('randomize and clear update the controls', () => {
  const d = openDevice();
  d.max.randomize('restDensity', 0, 'accentDensity', 1);
  for (let i = 1; i <= 16; i++) {
    assert.strictEqual(d.values.get(`rest_${i}`), 0);
    assert.strictEqual(d.values.get(`accent_${i}`), 1);
  }
  d.max.clear();
  for (let i = 1; i <= 16; i++) assert.strictEqual(d.values.get(`rest_${i}`), 1);
});

test('a saved set restores exactly the same pattern, repeatedly', () => {
  for (let run = 0; run < 50; run++) {
    const first = openDevice();
    first.max.setlength(1 + (run % 16));
    first.max.randomize();
    const saved = new Map(first.values);
    const second = openDevice(saved);
    second.max.sync();
    second.max.sync(); // live.thisdevice шлёт bang и после сохранения девайса
    assert.deepStrictEqual(second.rows(), first.rows());
    assert.strictEqual(second.length, first.length);
    assert.deepStrictEqual(second.values, saved);
    assert.deepStrictEqual(second.errors, []);
  }
});

test('setstep from a message shows up in the controls', () => {
  const d = openDevice();
  d.max.setstep(3, 'note', 4, 'octUp', 1, 'slide', 1, 'rest', 0);
  assert.deepStrictEqual(
    ['note_3', 'oct_3', 'slide_3', 'rest_3'].map((n) => d.values.get(n)),
    [4, 2, 1, 0]
  );
});

test('unknown control or bad value is reported', () => {
  const d = openDevice();
  for (const [name, value] of [['foo_1', 1], ['note_17', 1], ['note_0', 1], ['oct_1', 5], ['note_1', 99]]) {
    d.errors.length = 0;
    d.max.ui(name, value);
    assert.strictEqual(d.errors.length, 1, `${name} ${value}`);
  }
});

test('the message boxes in the patch are accepted by the script', () => {
  const d = openDevice();
  for (const box of boxes.values()) {
    if (box.maxclass !== 'message' || ['stop', 'getextra1', 'reset', 'cursor 0'].includes(box.text)) continue;
    const [selector, ...args] = box.text.split(' ');
    d.max[selector](...args.map((a) => (Number.isNaN(Number(a)) ? a : Number(a))));
  }
  assert.deepStrictEqual(d.errors, []);
});

const lane = (name) => [...boxes.values()].find((b) => b.maxclass === 'live.step' && b.varname === name);

test('mouse edits of every lane are wired to the script', () => {
  for (const name of ['octaves', 'gates']) {
    const step = lane(name);
    const [route] = targets(step.id, 3);
    assert.strictEqual(route.box.text, 'route changed extra1');
    const [ask] = targets(route.box.id, 0);
    assert.strictEqual(ask.box.text, 'getextra1');
    assert.strictEqual(targets(ask.box.id)[0].box, step);
    assert.strictEqual(targets(route.box.id, 1)[0].box.text, `prepend ${name}`);
  }
});

test('the clock marks the position on every lane and Stop clears it', () => {
  const find = (text) => [...boxes.values()].find((b) => b.text === text);
  const expr = [...boxes.values()].find((b) => (b.text || '').startsWith('expr '));
  const pitch = [...boxes.values()].find((b) => b.varname === 'pitch');
  for (const text of ['prepend set', 'prepend cursor']) {
    assert.ok(targets(expr.id).some((t) => t.box === find(text)), text);
  }
  assert.strictEqual(targets(find('prepend cursor').id)[0].box, pitch);
  for (const text of ['reset', 'cursor 0']) {
    assert.ok(targets(find('sel 0').id).some((t) => t.box === find(text)), text);
  }
  assert.strictEqual(targets(find('cursor 0').id)[0].box, pitch);
  for (const source of [find('prepend set'), find('reset')]) {
    assert.deepStrictEqual(targets(source.id).map((t) => t.box.varname).sort(), ['gates', 'octaves']);
  }
  assert.strictEqual(targets(pitch.id)[0].box.text, 'prepend bars');
});

test('the gate lane turns steps on and off', () => {
  const d = openDevice();
  d.max.sync();
  assert.deepStrictEqual(d.gates, Array(16).fill(0));
  d.paint(2, 1);
  assert.strictEqual(d.values.get('rest_2'), 0);
  assert.strictEqual(d.table.get(2), '36 80 60');
  d.paint(2, 0);
  assert.strictEqual(d.values.get('rest_2'), 1);
  assert.strictEqual(d.table.get(2), '-1 0 0');
  assert.deepStrictEqual(d.errors, []);
});

test('the gate lane follows randomize, clear and a reloaded set', () => {
  const d = openDevice();
  const expected = (device) => Array.from({ length: 16 }, (_, i) => 1 - device.values.get(`rest_${i + 1}`));
  d.max.randomize();
  assert.deepStrictEqual(d.gates, expected(d));
  const reloaded = openDevice(new Map(d.values));
  reloaded.max.sync();
  assert.deepStrictEqual(reloaded.gates, expected(d));
  d.max.clear();
  assert.deepStrictEqual(d.gates, Array(16).fill(0));
});

test('rest and octave are stored but edited only through the lanes', () => {
  for (let i = 1; i <= 16; i++) {
    for (const name of [`rest_${i}`, `oct_${i}`]) {
      const box = [...boxes.values()].find((b) => b.varname === name);
      assert.ok(!box.presentation, name);
      assert.strictEqual(box.saved_attribute_attributes.valueof.parameter_invisible, 1);
    }
  }
});

test('the octave lane shifts steps down and up', () => {
  const octave = lane('octaves');
  assert.deepStrictEqual([octave.extra1_min, octave.extra1_max, octave.extra1_signed], [-1, 1, 1]);
  const d = openDevice();
  d.max.sync();
  assert.deepStrictEqual(d.octaves, Array(16).fill(0));
  d.paint(1, 1);
  d.shift(1, 1);
  assert.deepStrictEqual([d.values.get('oct_1'), d.table.get(1)], [2, '48 80 60']);
  d.shift(1, -1);
  assert.deepStrictEqual([d.values.get('oct_1'), d.table.get(1)], [0, '24 80 60']);
  d.shift(1, 0);
  assert.deepStrictEqual([d.values.get('oct_1'), d.table.get(1)], [1, '36 80 60']);
  assert.deepStrictEqual(d.errors, []);
});

test('the octave lane follows randomize, clear and a reloaded set', () => {
  const d = openDevice();
  const expected = (device) => Array.from({ length: 16 }, (_, i) => device.values.get(`oct_${i + 1}`) - 1);
  d.max.randomize('octUpDensity', 0.5, 'octDownDensity', 0.5);
  assert.deepStrictEqual(d.octaves, expected(d));
  const reloaded = openDevice(new Map(d.values));
  reloaded.max.sync();
  assert.deepStrictEqual(reloaded.octaves, expected(d));
  d.max.clear();
  assert.deepStrictEqual(d.octaves, Array(16).fill(0));
});

test('dragging a bar changes the note, its menu and the step table', () => {
  const d = openDevice();
  d.max.sync();
  assert.deepStrictEqual(d.bars, Array(16).fill(1));
  d.click('rest_3', 0);
  d.click('oct_3', 2);
  d.drag(3, 8); // значение 8 = нота 7 (G)
  assert.strictEqual(d.values.get('note_3'), 7);
  assert.strictEqual(d.table.get(3), '55 80 60');
  assert.deepStrictEqual(d.errors, []);
});

test('the mouse cannot leave the TD-3 range', () => {
  const d = openDevice();
  d.max.sync();
  d.view.at(1, -50);
  assert.strictEqual(d.values.get('note_1'), 12);
  d.view.at(1, 500);
  assert.strictEqual(d.values.get('note_1'), 0);
});

test('bars follow the note menus, randomize, clear and a reloaded set', () => {
  const d = openDevice();
  const expected = (device) => Array.from({ length: 16 }, (_, i) => device.values.get(`note_${i + 1}`) + 1);
  d.click('note_5', 9);
  assert.strictEqual(d.bars[4], 10);
  d.max.randomize();
  assert.deepStrictEqual(d.bars, expected(d));
  const reloaded = openDevice(new Map(d.values));
  reloaded.max.sync();
  assert.deepStrictEqual(reloaded.bars, expected(d));
  d.max.clear();
  assert.deepStrictEqual(d.bars, Array(16).fill(1));
});

test('a short or broken bar list is rejected without changes', () => {
  const d = openDevice();
  d.max.sync();
  d.max.bars(1, 2, 3);
  d.max.bars(...Array(15).fill(5), 'x');
  assert.strictEqual(d.errors.length, 2);
  assert.strictEqual(d.values.get('note_1'), 0);
});

const dimmedSteps = (d) => [...d.inactive].sort();
const tiedSteps = (d) => Array.from({ length: 16 }, (_, i) => i + 1)
  .filter((i) => d.values.get(`tie_${i}`)).map((i) => `accent_${i}`).sort();

test('TIE dims the ACC button of that step only and keeps its value', () => {
  const d = openDevice();
  d.max.sync();
  assert.deepStrictEqual(dimmedSteps(d), []);
  d.click('accent_3', 1);
  d.click('tie_3', 1);
  assert.deepStrictEqual(dimmedSteps(d), ['accent_3']);
  assert.strictEqual(d.values.get('accent_3'), 1);
  d.click('tie_3', 0);
  assert.deepStrictEqual(dimmedSteps(d), []);
  d.click('rest_3', 0);
  assert.strictEqual(d.table.get(3), '36 120 60');
  assert.deepStrictEqual(d.errors, []);
});

test('removing TIE picks up whatever the dimmed button shows', () => {
  const d = openDevice();
  d.max.sync();
  d.click('rest_1', 0);
  d.click('tie_1', 1);
  d.values.set('accent_1', 1); // изменилась без вывода, пока была неактивна
  d.click('tie_1', 0);
  assert.strictEqual(d.table.get(1), '36 120 60');
});

test('dimming follows setstep, randomize, clear and a reloaded set', () => {
  const d = openDevice();
  d.max.setstep(2, 'tie', 1, 'accent', 1);
  assert.deepStrictEqual(dimmedSteps(d), ['accent_2']);
  d.max.setstep(2, 'tie', 0, 'accent', 0);
  assert.deepStrictEqual([dimmedSteps(d), d.values.get('accent_2')], [[], 0]);
  for (let run = 0; run < 30; run++) {
    d.max.randomize('tieDensity', 0.6, 'restDensity', 0.1);
    assert.deepStrictEqual(dimmedSteps(d), tiedSteps(d));
  }
  d.max.randomize('tieDensity', 1, 'restDensity', 0);
  const reloaded = openDevice(new Map(d.values));
  reloaded.max.sync();
  assert.deepStrictEqual(dimmedSteps(reloaded), tiedSteps(d));
  assert.deepStrictEqual(reloaded.rows(), d.rows());
  d.max.clear();
  assert.deepStrictEqual(dimmedSteps(d), []);
  assert.deepStrictEqual(d.errors, []);
});
