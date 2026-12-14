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
const generatorControls = controls.filter((b) => /^(gen_|mut_)/.test(b.varname));
const targets = (id, outlet = 0) => lines
  .filter((l) => l.source[0] === id && l.source[1] === outlet)
  .map((l) => ({ box: boxes.get(l.destination[0]), inlet: l.destination[1] }));

// saved - значения из "Live-сета"; без них берутся начальные значения параметров.
function openDevice(saved) {
  const values = new Map([...stored, ...generatorControls].map((b) => [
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
    // у списка Input есть и второй приёмник (затвор входа): он не в скрипт
    for (const { box: prepend } of targets(box.id).filter((x) => x.box.text.startsWith('prepend ui '))) {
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
  // кнопки маски: не параметры, при открытии всегда выключены
  const keys = new Map(Array.from({ length: 12 }, (_, i) => [`key_${i}`, 0]));
  const help = { on: 0 }; // состояние кнопки "?"
  const learn = { on: 0 }; // состояние кнопки LEARN
  context.patcher = {
    getnamed: (name) => (name === 'pitch' ? {
      message: (selector, ...args) => view.send(selector, ...args),
    } : keys.has(name) ? {
      message: (selector, value) => {
        assert.strictEqual(selector, 'set', name);
        keys.set(name, value);
      },
    } : name === 'scale_help' ? {
      message: (selector, value) => { help.on = value; },
    } : name === 'kick_learn' ? {
      message: (selector, value) => { assert.strictEqual(selector, 'set'); learn.on = value; },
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
    mask: () => [...keys.values()],
    // щелчок по кнопке маски
    key(i) {
      keys.set(`key_${i}`, 1 - keys.get(`key_${i}`));
      const box = [...boxes.values()].find((b) => b.varname === `key_${i}`);
      for (const { box: prepend } of targets(box.id)) {
        const [, selector, arg] = prepend.text.split(' ');
        max[selector](arg, keys.get(`key_${i}`));
      }
    },
    restore: (name) => output(name),
    // щелчок по "?" и то, что при этом нарисовано в дорожке PITCH
    toggleHelp() {
      help.on = 1 - help.on;
      const box = [...boxes.values()].find((b) => b.varname === 'scale_help');
      for (const { box: prepend } of targets(box.id)) {
        const [, selector, arg] = prepend.text.split(' ');
        max[selector](arg, help.on);
      }
    },
    helpText: () => view.text().map((t) => t.text).join(' '),
    help,
    learn,
    // щелчок по LEARN
    pressLearn() {
      learn.on = 1 - learn.on;
      const box = [...boxes.values()].find((b) => b.varname === 'kick_learn');
      for (const { box: prepend } of targets(box.id)) {
        const [, selector, arg] = prepend.text.split(' ');
        max[selector](arg, learn.on);
      }
    },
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

test('names are unique, 98 stored controls, UI fits the device view', () => {
  const names = controls.map((b) => b.varname);
  assert.strictEqual(new Set(names).size, names.length);
  assert.strictEqual(stored.length, 16 * 6 + 1 + 12 + 1);
  assert.strictEqual(generatorControls.length, 11);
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
  d.max.randomize('density', 1, 'accentProb', 1, 'tieProb', 0);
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
    if (box.maxclass !== 'message' || ['stop', 'getextra1', 'reset', 'cursor 0', 'set -1', '176, 123, 0'].includes(box.text)) continue;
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

test('the clock polls in milliseconds so a loop jump cannot strand it', () => {
  const all = [...boxes.values()];
  const find = (text) => all.find((b) => b.text === text);
  const metro = all.find((b) => (b.text || '').startsWith('metro'));
  assert.match(metro.text, /^metro \d+$/); // без долей транспорта и @quantize
  const feeds = (from, to) => targets(find(from).id).some((t) => t.box === find(to));
  assert.ok(feeds(metro.text, 'transport'));
  assert.ok(targets(find('transport').id, 7).some((t) => t.box === find('expr int($f1 / 120.)')));
  assert.ok(feeds('expr int($f1 / 120.)', 'change -1'));
  // фильтр стоит до деления на длину: иначе паттерн из 1 шага сыграл бы один раз
  assert.ok(feeds('change -1', 'expr $i1 % $i2 + 1'));
});

test('Play starts the clock, Stop halts it and forgets the last step', () => {
  const all = [...boxes.values()];
  const find = (text) => all.find((b) => b.text === text);
  const metro = all.find((b) => (b.text || '').startsWith('metro'));
  const feeds = (a, b) => targets(a.id).some((t) => t.box === b);
  assert.ok(feeds(find('plugsync~'), find('change')));
  assert.ok(feeds(find('change'), metro));
  assert.ok(feeds(find('sel 0'), find('set -1')));
  assert.ok(feeds(find('set -1'), find('change -1')));
});

test('the clock marks the position on every lane and Stop clears it', () => {
  const find = (text) => [...boxes.values()].find((b) => b.text === text);
  const expr = [...boxes.values()].find((b) => b.text === 'expr $i1 % $i2 + 1');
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
  d.max.randomize('octaveProb', 1);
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
    d.max.randomize('tieProb', 0.6, 'density', 0.9);
    assert.deepStrictEqual(dimmedSteps(d), tiedSteps(d));
  }
  d.max.randomize('tieProb', 1, 'density', 1);
  const reloaded = openDevice(new Map(d.values));
  reloaded.max.sync();
  assert.deepStrictEqual(dimmedSteps(reloaded), tiedSteps(d));
  assert.deepStrictEqual(reloaded.rows(), d.rows());
  d.max.clear();
  assert.deepStrictEqual(dimmedSteps(d), []);
  assert.deepStrictEqual(d.errors, []);
});

const notes16 = (d) => Array.from({ length: 16 }, (_, i) => d.values.get(`note_${i + 1}`));
const scaleOf = (root, intervals) => new Set(intervals.flatMap((i) => {
  const n = (root + i) % 12;
  return n === 0 ? [0, 12] : [n];
}));

test('RND uses the current Root, Scale and dials', () => {
  const d = openDevice();
  d.max.sync();
  d.click('gen_root', 9);   // A
  d.click('gen_scale', 5);  // Blues
  d.click('gen_density', 100);
  d.click('gen_accent', 100);
  d.click('gen_tie', 0);
  d.click('gen_slide', 0);
  d.click('gen_octave', 0);
  const allowed = scaleOf(9, [0, 3, 5, 6, 7, 10]);
  for (let run = 0; run < 30; run++) {
    d.max.randomize();
    assert.ok(notes16(d).every((n) => allowed.has(n)), String(notes16(d)));
    for (let i = 1; i <= 16; i++) {
      assert.deepStrictEqual(
        ['rest', 'accent', 'tie', 'slide', 'oct'].map((f) => d.values.get(`${f}_${i}`)),
        [0, 1, 0, 0, 1]);
    }
  }
  assert.deepStrictEqual(d.errors, []);
});

test('generator settings survive a reload of the set', () => {
  const first = openDevice();
  first.click('gen_root', 2);
  first.click('gen_scale', 2); // Phrygian
  first.click('gen_density', 100);
  const second = openDevice(new Map(first.values));
  second.max.sync();
  second.max.randomize();
  const allowed = scaleOf(2, [0, 1, 3, 5, 7, 8, 10]);
  assert.ok(notes16(second).every((n) => allowed.has(n)));
  assert.ok(Array.from({ length: 16 }, (_, i) => second.values.get(`rest_${i + 1}`)).every((r) => r === 0));
});

test('MUTATE changes a few steps using the MUTATE dial', () => {
  const d = openDevice();
  d.max.sync();
  d.max.randomize('density', 1, 'tieProb', 0, 'slideProb', 0);
  const snapshot = () => Array.from({ length: 16 }, (_, i) =>
    ['note', 'oct', 'accent', 'tie', 'rest'].map((f) => d.values.get(`${f}_${i + 1}`)).join());
  d.click('mut_amount', 0);
  const start = snapshot();
  d.max.mutate();
  assert.deepStrictEqual(snapshot(), start);
  d.click('mut_amount', 25);
  for (let run = 0; run < 50; run++) {
    const before = snapshot();
    d.max.mutate();
    assert.ok(snapshot().filter((s, i) => s !== before[i]).length <= 4);
  }
  assert.deepStrictEqual(d.errors, []);
});

test('the scale menu matches the script and defaults to minor pentatonic', () => {
  const menu = controls.find((b) => b.varname === 'gen_scale').saved_attribute_attributes.valueof;
  assert.strictEqual(menu.parameter_enum.length, 13);
  assert.strictEqual(menu.parameter_enum[12], 'Custom');
  assert.strictEqual(menu.parameter_enum[menu.parameter_initial[0]], 'Min Pent');
  const d = openDevice();
  d.max.sync();
  d.max.randomize('density', 1);
  const allowed = scaleOf(0, [0, 3, 5, 7, 10]);
  assert.ok(notes16(d).every((n) => allowed.has(n)));
});

test('dials are labelled with short names, not internal ones', () => {
  const labels = [];
  for (const box of controls) {
    const { parameter_longname: long, parameter_shortname: short } = box.saved_attribute_attributes.valueof;
    assert.deepStrictEqual(patcher.parameters[box.id], [long, short, 0]);
    if (box.maxclass === 'live.dial') labels.push(short);
  }
  assert.deepStrictEqual(labels, ['DENS', 'ACCENT', 'SLIDE', 'OCTAVE', 'TIE', 'MUTATE']);
});

test('RND and MUTATE sit together in the panel, CLR on its own row below', () => {
  const rect = (name) => controls.find((b) => b.varname === name).presentation_rect;
  const panelX = rect('gen_root')[0];
  assert.strictEqual(rect('random')[0], panelX);
  assert.strictEqual(rect('random')[1], rect('mutate')[1]);
  assert.ok(rect('random')[0] + rect('random')[2] <= rect('mutate')[0]);
  assert.ok(rect('clear')[1] >= rect('random')[1] + rect('random')[3]);
});

test('all controls are left of the pattern and nothing overlaps', () => {
  const shown = [...boxes.values()].filter((b) => b.presentation);
  const gridX = shown.find((b) => b.varname === 'pitch').presentation_rect[0];
  for (const name of ['gen_root', 'gen_scale', 'gen_density', 'gen_accent', 'mut_amount', 'random', 'mutate', 'clear', 'pattern_length']) {
    const [x, , w] = controls.find((b) => b.varname === name).presentation_rect;
    assert.ok(x + w <= gridX, name);
  }
  // подписи (live.comment) имеют поля и могут касаться, сами элементы - нет
  const solid = shown.filter((b) => b.maxclass !== 'live.comment');
  solid.forEach((a, i) => solid.slice(i + 1).forEach((b) => {
    const [ax, ay, aw, ah] = a.presentation_rect;
    const [bx, by, bw, bh] = b.presentation_rect;
    const overlap = ax < bx + bw && bx < ax + aw && ay < by + bh && by < ay + ah;
    assert.ok(!overlap, `${a.varname} overlaps ${b.varname}`);
  }));
});

const bitsOf = (...intervals) => Array.from({ length: 12 }, (_, i) => (intervals.includes(i) ? 1 : 0));
const storedMask = (d) => Array.from({ length: 12 }, (_, i) => d.values.get(`mask_${i}`));
const CUSTOM = 12;

test('mask keys and "?" are lit toggles that the set does not store', () => {
  for (const name of [...Array.from({ length: 12 }, (_, i) => `key_${i}`), 'scale_help']) {
    const box = controls.find((b) => b.varname === name);
    const valueof = box.saved_attribute_attributes.valueof;
    assert.ok(box.presentation, name);
    assert.deepStrictEqual([box.maxclass, box.mode, box.parameter_enable], ['live.text', 1, 1], name);
    assert.strictEqual(valueof.parameter_invisible, 2, name);
    assert.ok(!valueof.parameter_initial_enable, `${name}: no output on load`);
  }
  for (let i = 0; i < 12; i++) {
    const stored = controls.find((b) => b.varname === `mask_${i}`);
    assert.ok(!stored.presentation);
    assert.strictEqual(stored.saved_attribute_attributes.valueof.parameter_invisible, 1);
  }
});

test('choosing a preset fills the mask', () => {
  const d = openDevice();
  d.max.sync();
  assert.deepStrictEqual(d.mask(), bitsOf(0, 3, 5, 7, 10));
  d.click('gen_scale', 7); // Maj Pent
  assert.deepStrictEqual(d.mask(), bitsOf(0, 2, 4, 7, 9));
  assert.deepStrictEqual(storedMask(d), bitsOf(0, 2, 4, 7, 9));
  d.click('gen_scale', CUSTOM); // выбор Custom маску не меняет
  assert.deepStrictEqual(d.mask(), bitsOf(0, 2, 4, 7, 9));
  assert.deepStrictEqual(d.errors, []);
});

test('editing the mask switches the list to Custom and RND/MUTATE follow it', () => {
  const d = openDevice();
  d.max.sync();
  d.click('gen_scale', 5); // Blues: 0 3 5 6 7 10
  d.key(6);                // выключить b5
  d.key(1);                // включить b2
  assert.strictEqual(d.values.get('gen_scale'), CUSTOM);
  assert.deepStrictEqual(d.mask(), bitsOf(0, 1, 3, 5, 7, 10));
  assert.deepStrictEqual(storedMask(d), bitsOf(0, 1, 3, 5, 7, 10));
  d.click('gen_root', 4);
  d.click('gen_density', 100);
  const allowed = scaleOf(4, [0, 1, 3, 5, 7, 10]);
  for (let run = 0; run < 40; run++) {
    if (run % 2) d.max.mutate(); else d.max.randomize();
    assert.ok(notes16(d).every((n) => allowed.has(n)), String(notes16(d)));
  }
  assert.deepStrictEqual(d.errors, []);
});

test('with every key off RND still works and plays the tonic', () => {
  const d = openDevice();
  d.max.sync();
  for (const i of [0, 3, 5, 7, 10]) d.key(i);
  assert.deepStrictEqual(d.mask(), bitsOf());
  d.click('gen_root', 7);
  d.max.randomize('density', 1);
  d.max.mutate('amount', 1);
  assert.ok(notes16(d).every((n) => n === 7));
  assert.deepStrictEqual(d.errors, []);
});

test('a saved scale and mask survive loading in any order', () => {
  let seed = 3;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let run = 0; run < 200; run++) {
    const first = openDevice();
    first.max.sync();
    first.click('gen_scale', run % 13);
    if (run % 2) { first.key(run % 12); first.key((run * 5) % 12); }
    const saved = new Map(first.values);
    const second = openDevice(new Map(saved));
    // Live восстанавливает параметры в неизвестном порядке, потом идёт sync
    const order = [...saved.keys()].filter((n) => /^(mask_|gen_)/.test(n))
      .map((n) => [random(), n]).sort().map(([, n]) => n);
    order.forEach((name) => second.restore(name));
    second.max.sync();
    assert.strictEqual(second.values.get('gen_scale'), saved.get('gen_scale'), `run ${run}`);
    assert.deepStrictEqual(storedMask(second), storedMask(first), `run ${run}`);
    assert.deepStrictEqual(second.mask(), first.mask(), `run ${run}`);
    assert.deepStrictEqual(second.errors, []);
  }
});

test('"?" shows mood, description and notes of the scale from the chosen root', () => {
  const d = openDevice();
  d.max.sync();
  assert.strictEqual(d.helpText(), '');
  d.click('gen_scale', 2); // Phrygian
  d.toggleHelp();
  assert.match(d.helpText(), /^C Phrygian - тревожный, восточный/);
  assert.match(d.helpText(), /Ноты: C Db Eb F G Ab Bb$/);
  d.click('gen_root', 9);
  assert.match(d.helpText(), /Ноты: A Bb C D E F G$/);
  d.click('gen_scale', 5);
  assert.match(d.helpText(), /^A Blues/);
  d.key(6);
  assert.match(d.helpText(), /^A Custom .*Ноты: A C D E G$/);
  d.toggleHelp();
  assert.strictEqual(d.helpText(), '');
  assert.ok(d.view.paint().length > 16, 'bars are back');
  assert.deepStrictEqual(d.errors, []);
});

test('the pattern cannot be edited through the open help', () => {
  const d = openDevice();
  d.max.sync();
  d.toggleHelp();
  d.drag(1, 9); // только закрывает подсказку
  assert.strictEqual(d.values.get('note_1'), 0);
  d.toggleHelp();
  d.max.randomize(); // паттерн меняется, подсказка остаётся
  assert.match(d.helpText(), /Min Pent/);
  d.toggleHelp();
  d.max.clear();
  d.drag(1, 9);
  assert.strictEqual(d.values.get('note_1'), 8);
});

test('the help of every scale fits into the pitch lane', () => {
  const d = openDevice();
  d.max.sync();
  d.toggleHelp();
  for (let scale = 0; scale <= 12; scale++) {
    for (let root = 0; root < 12; root++) {
      d.click('gen_scale', scale);
      d.click('gen_root', root);
      const lines = d.view.text();
      assert.ok(lines.length >= 3 && lines.every((l) => l.y <= 56), `scale ${scale}: ${lines.length} lines`);
      assert.ok(lines.every((l) => l.text.length * 6 <= 532), `scale ${scale}`);
    }
  }
});

test('an older set without a stored mask still gives the preset mask in Custom', () => {
  const old = openDevice();
  const saved = new Map(old.values);
  saved.set('gen_scale', 5); // Blues, а mask_* остались начальными (Min Pent)
  const d = openDevice(saved);
  d.max.sync();
  d.click('gen_scale', CUSTOM);
  assert.deepStrictEqual(d.mask(), bitsOf(0, 3, 5, 6, 7, 10));
});

test('the hint title spells the root like the note list', () => {
  const d = openDevice();
  d.max.sync();
  d.toggleHelp();
  d.click('gen_scale', 1); // Minor
  d.click('gen_root', 10);
  assert.match(d.helpText(), /^Bb Minor .*Ноты: Bb C Db Eb F Gb Ab$/);
});

test('sync leaves the "?" button matching the hint', () => {
  const d = openDevice();
  d.help.on = 1; // кнопка осталась зажжённой после перезагрузки скрипта
  d.max.sync();
  assert.deepStrictEqual([d.help.on, d.helpText()], [0, '']);
  d.toggleHelp();
  d.max.sync();
  assert.strictEqual(d.help.on, 1);
  assert.notStrictEqual(d.helpText(), '');
});

test('"?" closes the hint even if the button sends the same value every click', () => {
  const d = openDevice();
  d.max.sync();
  for (const value of [1, 1, 0, 0]) {
    const before = d.helpText() !== '';
    d.max.ui('scale_help', value);
    assert.strictEqual(d.helpText() !== '', !before);
    assert.strictEqual(d.help.on, before ? 0 : 1);
  }
});

test('a click on the hint closes it and does not edit the note under the mouse', () => {
  const d = openDevice();
  d.max.sync();
  d.toggleHelp();
  d.drag(3, 9); // нажатие и отпускание на подсказке
  assert.deepStrictEqual([d.helpText(), d.help.on, d.values.get('note_3')], ['', 0, 0]);
  d.drag(3, 9); // следующий щелчок уже правит столбик
  assert.strictEqual(d.values.get('note_3'), 8);
  assert.deepStrictEqual(d.errors, []);
});

test('anything the buttons send while loading is ignored', () => {
  const d = openDevice();
  for (let i = 0; i < 12; i++) d.max.ui(`key_${i}`, 0);
  d.max.ui('scale_help', 0);
  d.max.sync();
  assert.deepStrictEqual(d.mask(), bitsOf(0, 3, 5, 7, 10));
  assert.strictEqual(d.values.get('gen_scale'), 4);
  assert.strictEqual(d.helpText(), '');
  assert.deepStrictEqual(d.errors, []);
});

test('Rhythm sits under the scale keys and RND / MUTATE follow it', () => {
  const rect = (name) => controls.find((b) => b.varname === name).presentation_rect;
  assert.ok(rect('gen_rhythm')[1] >= rect('key_11')[1] + rect('key_11')[3]);
  assert.ok(rect('random')[1] >= rect('gen_rhythm')[1] + rect('gen_rhythm')[3]);
  const items = controls.find((b) => b.varname === 'gen_rhythm').saved_attribute_attributes.valueof.parameter_enum;
  assert.strictEqual(items.length, 7);
  assert.strictEqual(items[1], 'Offbeat');
});

test('RND with Euclid puts the hits where the rhythm says; the choice is saved', () => {
  const d = openDevice();
  d.max.sync();
  d.click('gen_rhythm', 6);   // Euclid
  d.click('gen_density', 25); // 4 удара
  for (let run = 0; run < 10; run++) {
    d.max.randomize();
    const hits = Array.from({ length: 16 }, (_, i) => i + 1).filter((i) => d.values.get(`rest_${i}`) === 0);
    assert.deepStrictEqual(hits, [1, 5, 9, 13]);
  }
  d.click('gen_rhythm', 1);   // Offbeat
  d.click('gen_density', 40);
  d.max.randomize();
  for (const i of [3, 7, 11, 15]) assert.strictEqual(d.values.get(`rest_${i}`), 0, `step ${i}`);
  const second = openDevice(new Map(d.values));
  second.restore('gen_rhythm');
  second.max.sync();
  second.click('gen_density', 40);
  second.max.randomize();
  for (const i of [3, 7, 11, 15]) assert.strictEqual(second.values.get(`rest_${i}`), 0, `restored ${i}`);
  assert.deepStrictEqual([d.errors, second.errors], [[], []]);
});

test('an unknown rhythm index is reported, the rhythm weights can be set by config', () => {
  const d = openDevice();
  d.max.sync();
  d.click('gen_rhythm', 99);
  assert.strictEqual(d.errors.length, 1);
  d.errors.length = 0;
  d.click('gen_rhythm', 6);
  d.max.config('rhythmRotation', 1);
  d.click('gen_density', 25);
  d.max.randomize();
  const hits = Array.from({ length: 16 }, (_, i) => i + 1).filter((i) => d.values.get(`rest_${i}`) === 0);
  assert.deepStrictEqual(hits, [2, 6, 10, 14]);
  assert.deepStrictEqual(d.errors, []);
});

// ----- вход с кика -----
const KICK_MASK_VALUE = 1 + 16 + 256 + 4096; // шаги 1, 5, 9, 13
const learnKicks = (d, bar = 10) => {
  d.pressLearn();
  for (const [step, offset] of [[0, 0], [4, 0], [8, 0], [12, 0], [4, 1]]) {
    d.max.kick(36, 100, step, bar + offset);
  }
};
const restSteps = (d) => Array.from({ length: 16 }, (_, i) => i + 1)
  .filter((i) => d.values.get(`rest_${i}`) === 0);
const kickMarks = (d) => d.view.paint()
  .filter((r) => r.y === 0 && r.h === 4 && Math.abs(r.color[1] - 0.3) < 1e-9)
  .map((r) => Math.round((r.x - 2) / (544 / 16)) + 1);
const connectedTo = (from, to, fromOutlet = 0, toInlet) => lines.some((l) =>
  l.source[0] === from.id && l.source[1] === fromOutlet && l.destination[0] === to.id
  && (toInlet === undefined || l.destination[1] === toInlet));
const byText = (text) => [...boxes.values()].find((b) => b.text === text);

test('the input never reaches the TD-3 while Input is not Off; kicks go through the transport', () => {
  const midiin = byText('midiin');
  const midiout = byText('midiout');
  const gate = byText('gate 1 1');
  assert.ok(!connectedTo(midiin, midiout), 'no direct way from midiin to midiout');
  assert.ok(connectedTo(midiin, gate, 0, 1));
  assert.ok(connectedTo(gate, midiout));
  const menu = controls.find((b) => b.varname === 'gen_input');
  const open = byText('expr $i1 == 0');
  assert.ok(connectedTo(menu, open));
  assert.ok(connectedTo(open, gate, 0, 0));
  // нота, velocity, шаг и такт собираются в одно сообщение "kick"
  const parse = byText('midiparse');
  const hit = byText('t l b');
  const position = boxes.get(lines.find((l) => l.source[0] === hit.id && l.source[1] === 1).destination[0]);
  assert.strictEqual(position.text, 'transport');
  assert.ok(connectedTo(midiin, parse));
  assert.ok(connectedTo(parse, hit));
  const pack = byText('pack 0 0 0 0');
  assert.ok(connectedTo(byText('expr int($f1 / 120. + 0.5) % 16'), pack, 0, 2));
  assert.ok(connectedTo(byText('expr int(($f1 + 60.) / 1920.)'), pack, 0, 3));
  assert.ok(connectedTo(pack, byText('prepend kick')));
  const v8 = [...boxes.values()].find((b) => (b.text || '').startsWith('v8 '));
  assert.ok(connectedTo(byText('prepend kick'), v8));
  // правый выход trigger (позиция) раньше левого (нота): выходы идут справа налево
  assert.strictEqual(hit.numoutlets, 2);
});

test('Input menu: Off and Lock; LEARN is a lit button that is not stored; kick_mask is stored', () => {
  const items = controls.find((b) => b.varname === 'gen_input').saved_attribute_attributes.valueof.parameter_enum;
  assert.deepStrictEqual(items, ['Off', 'Lock']);
  const learn = controls.find((b) => b.varname === 'kick_learn');
  assert.strictEqual(learn.saved_attribute_attributes.valueof.parameter_invisible, 2);
  assert.strictEqual(learn.mode, 1);
  const kick = controls.find((b) => b.varname === 'kick_mask');
  assert.strictEqual(kick.saved_attribute_attributes.valueof.parameter_invisible, 1);
  assert.strictEqual(kick.saved_attribute_attributes.valueof.parameter_mmax, 65535);
  const rect = (name) => controls.find((b) => b.varname === name).presentation_rect;
  assert.ok(rect('gen_input')[1] >= rect('gen_rhythm')[1] + rect('gen_rhythm')[3]);
  assert.ok(rect('random')[1] >= rect('gen_input')[1] + rect('gen_input')[3]);
  assert.ok(rect('kick_learn')[0] >= rect('gen_input')[0] + rect('gen_input')[2]);
});

test('LEARN records the kick of two bars, then lights off and stores the mask', () => {
  const d = openDevice();
  d.max.sync();
  assert.deepStrictEqual(kickMarks(d), []);
  learnKicks(d);
  assert.strictEqual(d.learn.on, 1, 'still learning inside the window');
  assert.deepStrictEqual(kickMarks(d), [1, 5, 9, 13], 'caught hits are shown at once');
  assert.strictEqual(d.values.get('kick_mask'), 0, 'nothing stored before it ends');
  d.max.kick(36, 100, 2, 12); // третий такт: окно закончилось
  assert.strictEqual(d.learn.on, 0);
  assert.strictEqual(d.values.get('kick_mask'), KICK_MASK_VALUE);
  assert.deepStrictEqual(kickMarks(d), [1, 5, 9, 13]);
  assert.deepStrictEqual(d.errors, []);
});

test('only the kick note, only note-on and only while learning count', () => {
  const d = openDevice();
  d.max.sync();
  d.max.kick(36, 100, 0, 1); // LEARN не нажат
  d.pressLearn();
  d.max.kick(38, 100, 1, 1); // снейр
  d.max.kick(36, 0, 2, 1);   // note-off
  d.pressLearn();            // повторный щелчок завершает обучение
  assert.strictEqual(d.values.get('kick_mask'), 0);
  assert.deepStrictEqual(kickMarks(d), []);
  d.pressLearn();
  d.max.kick(36, 90, 3, 1);
  d.pressLearn();
  assert.strictEqual(d.values.get('kick_mask'), 8, 'a second click ends and keeps what was caught');
  assert.strictEqual(d.learn.on, 0);
  assert.deepStrictEqual(d.errors, []);
});

test('an empty LEARN keeps the old kick; a new one replaces it', () => {
  const d = openDevice();
  d.max.sync();
  learnKicks(d);
  d.max.kick(36, 100, 2, 12);
  d.pressLearn();
  d.pressLearn(); // ничего не поймано
  assert.strictEqual(d.values.get('kick_mask'), KICK_MASK_VALUE);
  assert.deepStrictEqual(kickMarks(d), [1, 5, 9, 13]);
  d.pressLearn();
  d.max.kick(36, 100, 6, 20);
  d.pressLearn();
  assert.strictEqual(d.values.get('kick_mask'), 64);
  assert.deepStrictEqual(kickMarks(d), [7]);
});

test('Kick Note: Any takes any note, learnBars sets the window, bad values are refused', () => {
  const d = openDevice();
  d.max.sync();
  d.click('gen_kicknote', 0); // Any
  d.max.config('learnBars', 1);
  d.pressLearn();
  d.max.kick(40, 100, 5, 7);
  d.max.kick(41, 100, 6, 8); // следующий такт: окно в один такт закончилось
  assert.strictEqual(d.values.get('kick_mask'), 32);
  assert.deepStrictEqual(d.errors, []);
  for (const [key, value] of [['kickNote', 36], ['learnBars', 0], ['learnBars', 17], ['learnBars', 1.5]]) {
    d.max.config(key, value);
  }
  assert.strictEqual(d.errors.length, 4, 'kickNote is set by the list only');
});

test('a bad kick message is reported and changes nothing', () => {
  const d = openDevice();
  d.max.sync();
  d.pressLearn();
  d.max.kick(36, 100, 16, 1);
  d.max.kick(36, 100, 1.5, 1);
  d.max.kick(36, 100, 1, 'x');
  assert.strictEqual(d.errors.length, 3);
  d.pressLearn();
  assert.strictEqual(d.values.get('kick_mask'), 0);
});

test('Lock plays the learned kick; Off ignores it', () => {
  const d = openDevice();
  d.max.sync();
  learnKicks(d);
  d.max.kick(36, 100, 2, 12);
  d.click('gen_density', 40);
  d.click('gen_input', 1); // Lock
  for (let run = 0; run < 20; run++) {
    d.max.randomize();
    for (const i of [1, 5, 9, 13]) assert.ok(restSteps(d).includes(i), `run ${run} step ${i}`);
  }
  d.click('gen_input', 0); // Off
  let missed = 0;
  for (let run = 0; run < 40; run++) {
    d.max.randomize();
    if ([1, 5, 9, 13].some((i) => !restSteps(d).includes(i))) missed++;
  }
  assert.ok(missed > 0, 'without Lock the kick steps are not guaranteed');
  assert.deepStrictEqual(d.errors, []);
});

test('the kick and the Input choice survive a reload of the set', () => {
  const first = openDevice();
  first.max.sync();
  learnKicks(first);
  first.max.kick(36, 100, 2, 12);
  first.click('gen_input', 1);
  const second = openDevice(new Map(first.values));
  second.restore('gen_input');
  second.restore('kick_mask');
  second.max.sync();
  assert.deepStrictEqual(kickMarks(second), [1, 5, 9, 13]);
  assert.strictEqual(second.learn.on, 0);
  second.click('gen_density', 40);
  second.max.randomize();
  for (const i of [1, 5, 9, 13]) assert.ok(restSteps(second).includes(i), `step ${i}`);
  assert.deepStrictEqual([first.errors, second.errors], [[], []]);
});

test('a bad stored kick value is reported', () => {
  const d = openDevice();
  d.max.sync();
  d.click('kick_mask', 70000);
  d.click('kick_mask', 1.5);
  assert.strictEqual(d.errors.length, 2);
});

test('a LEARN click while the set loads does nothing', () => {
  const d = openDevice();
  d.max.ui('kick_learn', 1); // до sync
  d.max.sync();
  d.max.kick(36, 100, 0, 1);
  assert.deepStrictEqual(kickMarks(d), []);
  assert.deepStrictEqual(d.errors, []);
});

test('the learning window counts bars, so it also ends inside a looping clip', () => {
  const d = openDevice();
  d.max.sync();
  d.pressLearn();
  for (const bar of [1, 1, 2, 2, 1]) d.max.kick(36, 100, 4, bar); // петля из двух тактов
  assert.strictEqual(d.learn.on, 0, 'the third bar (after the wrap) closes the window');
  assert.strictEqual(d.values.get('kick_mask'), 16);
  d.pressLearn();
  for (const bar of [5, 4, 3]) d.max.kick(36, 100, 2, bar); // перемотка назад
  assert.strictEqual(d.learn.on, 0);
  assert.deepStrictEqual(d.errors, []);
});

test('a LEARN lamp left on in the set is switched off when the device loads', () => {
  const d = openDevice();
  d.learn.on = 1; // Live восстановил горящую кнопку
  d.max.sync();
  assert.strictEqual(d.learn.on, 0);
  d.max.kick(36, 100, 0, 1);
  assert.deepStrictEqual(kickMarks(d), []);
});

test('closing the input gate releases the notes that already passed', () => {
  const open = byText('expr $i1 == 0');
  const closed = byText('select 0');
  const allOff = byText('176, 123, 0');
  assert.ok(connectedTo(open, closed));
  assert.ok(connectedTo(closed, allOff, 0));
  assert.ok(connectedTo(allOff, byText('midiout')));
});

test('Kick Note list: Any, then C0..B2 named as in Live, C1 by default', () => {
  const menu = controls.find((b) => b.varname === 'gen_kicknote').saved_attribute_attributes.valueof;
  assert.strictEqual(menu.parameter_enum[0], 'Any');
  assert.strictEqual(menu.parameter_enum[1], 'C0');
  assert.strictEqual(menu.parameter_enum[menu.parameter_initial[0]], 'C1');
  assert.strictEqual(menu.parameter_enum[menu.parameter_enum.length - 1], 'B2');
  assert.strictEqual(menu.parameter_enum.length, 37);
  const rect = (name) => controls.find((b) => b.varname === name).presentation_rect;
  assert.ok(rect('gen_kicknote')[1] >= rect('gen_input')[1] + rect('gen_input')[3]);
  assert.ok(rect('random')[1] >= rect('gen_kicknote')[1] + rect('gen_kicknote')[3]);
});

test('only the chosen kick note is learned; the choice is saved with the set', () => {
  const d = openDevice();
  d.max.sync();
  d.click('gen_kicknote', 1 + (38 - 24)); // D1: снейр как "кик"
  d.pressLearn();
  d.max.kick(36, 100, 0, 1); // C1 уже не кик
  d.max.kick(38, 100, 4, 1);
  d.pressLearn();
  assert.strictEqual(d.values.get('kick_mask'), 16);
  const second = openDevice(new Map(d.values));
  second.restore('gen_kicknote');
  second.max.sync();
  second.pressLearn();
  second.max.kick(36, 100, 2, 1);
  second.max.kick(38, 100, 6, 1);
  second.pressLearn();
  assert.strictEqual(second.values.get('kick_mask'), 64);
  d.click('gen_kicknote', 99);
  assert.strictEqual(d.errors.length, 1);
});
