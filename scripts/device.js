// Генерирует device/td3.amxd: Max MIDI Effect с интерфейсом на 16 шагов.
// Заголовок файла и свойства патча взяты из штатного шаблона Live
// "Max MIDI Effect.amxd", объекты интерфейса - по образцу девайсов из Live.
const fs = require('node:fs');
const path = require('node:path');

const OUT = path.join(__dirname, '..', 'device', 'td3.amxd');
// названия ладов - из того же файла, что и интервалы
const Scales = new Function(
  fs.readFileSync(path.join(__dirname, '..', 'src', 'scales.js'), 'utf8') + '\nreturn Scales;')();
const Rhythms = new Function(
  fs.readFileSync(path.join(__dirname, '..', 'src', 'rhythms.js'), 'utf8') + '\nreturn Rhythms;')();
const STEPS = 16;
const CLOCK_MS = 2; // как часто спрашивать позицию у транспорта
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B', "C'"];
const OCTAVES = ['DN', '-', 'UP'];
const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const RHYTHMS = Rhythms.LIST.map((r) => r.name); // порядок = Pattern.RHYTHM_NAMES
const KICK_NOTES = Rhythms.KICK_NOTES.map((n) => Rhythms.noteName(n)); // порядок = Rhythms.KICK_NOTES
const INPUTS = ['Off', 'Lock']; // порядок = Pattern.KICK_MODES
const SCALES = [...Scales.LIST.map((s) => s.name), 'Custom']; // порядок = Pattern.SCALE_NAMES
// ступени от тоники для кнопок маски
const DEGREES = ['1', 'b2', '2', 'b3', '3', '4', 'b5', '5', 'b6', '6', 'b7', '7'];
const DEFAULT_MASK = [0, 3, 5, 7, 10]; // Min Pent

// Раскладка окна девайса (высота у всех девайсов Live 169 px)
// слева направо: тональность и кнопки, ручки, названия рядов, 16 шагов
const PANEL_X = 4;
const PANEL_WIDTH = 142;
const DIAL_X = PANEL_X + PANEL_WIDTH + 4;
const LABEL_X = DIAL_X + 2 * 48 + 2;
const GRID_X = LABEL_X + 40;
const COLUMN = 34;
const ROWS = { bars: 0, note: 59, octaves: 74, accent: 103, slide: 118, tie: 133, gates: 149 };
const BARS_HEIGHT = 58;
const OCTAVES_HEIGHT = 28;
const GATES_HEIGHT = 20;
const ROW_LABELS = { note: 'NOTE', octaves: 'OCT', accent: 'ACC', slide: 'SLIDE', tie: 'TIE', gates: 'PLAY' };
const TOGGLES = { accent: 'ACC', slide: 'SLD', tie: 'TIE' };

function buildPatcher() {
  const boxes = [];
  const lines = [];
  const parameters = {};

  function add(box) {
    const id = `obj-${boxes.length + 1}`;
    boxes.push({ box: { id, ...box } });
    return id;
  }

  function connect(from, outlet, to, inlet) {
    lines.push({ patchline: { source: [from, outlet], destination: [to, inlet] } });
  }

  function object(text, x, y, inlets, outlettype, extra) {
    const box = {
      maxclass: 'newobj',
      text,
      numinlets: inlets,
      numoutlets: outlettype.length,
      patching_rect: [x, y, Math.max(40, text.length * 6.5), 20],
      ...extra,
    };
    if (outlettype.length) box.outlettype = outlettype;
    return add(box);
  }

  function message(text, x, y) {
    return add({
      maxclass: 'message',
      text,
      numinlets: 2,
      numoutlets: 1,
      outlettype: [''],
      patching_rect: [x, y, Math.max(40, text.length * 6.5), 20],
    });
  }

  function comment(text, rect, justification = 1) {
    return add({
      maxclass: 'live.comment',
      text,
      textjustification: justification,
      numinlets: 1,
      numoutlets: 0,
      patching_rect: [900 + rect[0], 20 + rect[1], rect[2], rect[3]],
      presentation: 1,
      presentation_rect: rect,
    });
  }

  // Объект интерфейса с параметром Live. invisible: 1 - хранится в сете, но не
  // автоматизируется; 2 - не хранится (кнопки).
  function control(maxclass, name, rect, outlettype, valueof, extra) {
    const id = add({
      maxclass,
      varname: name,
      numinlets: 1,
      numoutlets: outlettype.length,
      outlettype,
      parameter_enable: 1,
      ...(rect
        ? { patching_rect: [900 + rect[0], 20 + rect[1], rect[2], rect[3]], presentation: 1, presentation_rect: rect }
        : { patching_rect: [1060, 200, 40, 15] }),
      saved_attribute_attributes: {
        valueof: { parameter_longname: name, parameter_shortname: name, ...valueof },
      },
      ...extra,
    });
    // подпись Max берёт и отсюда, поэтому здесь то же короткое имя
    parameters[id] = [
      valueof.parameter_longname || name, valueof.parameter_shortname || name, 0];
    return id;
  }

  function stored(initial, rest) {
    return {
      parameter_invisible: 1,
      parameter_initial_enable: 1,
      parameter_initial: [initial],
      ...rest,
    };
  }

  function menu(name, rect, items, initial) {
    return control('live.menu', name, rect, ['', '', 'float'],
      stored(initial, { parameter_type: 2, parameter_enum: items, parameter_mmax: items.length - 1 }));
  }

  function toggle(name, rect, label, initial) {
    return control('live.text', name, rect, ['', ''],
      stored(initial, { parameter_type: 2, parameter_enum: ['off', 'on'], parameter_mmax: 1 }),
      { text: label, texton: label });
  }

  function button(name, rect, label) {
    return control('live.text', name, rect, ['', ''],
      { parameter_type: 2, parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_invisible: 2 },
      { mode: 0, text: label, texton: label });
  }

  // Ручки и списки генератора: хранятся в сете и доступны для mapping.
  // long - имя в списках automation и mapping Live; имя объекта остаётся своим
  function dial(name, rect, long, label, percent) {
    return control('live.dial', name, rect, ['', 'float'], {
      parameter_longname: long,
      parameter_shortname: label,
      parameter_type: 0,
      parameter_mmax: 100,
      parameter_unitstyle: 5,
      parameter_initial_enable: 1,
      parameter_initial: [percent],
    });
  }

  function choice(name, rect, label, items, initial) {
    return control('live.menu', name, rect, ['', '', 'float'], {
      parameter_longname: label,
      parameter_shortname: label,
      parameter_type: 2,
      parameter_enum: items,
      parameter_mmax: items.length - 1,
      parameter_initial_enable: 1,
      parameter_initial: [initial],
    });
  }

  // Кнопка с подсветкой, значение которой в сете не хранится (скрытый параметр).
  // Без параметра live.text в Live не держит состояние "вкл/выкл".
  function lamp(name, rect, label) {
    return control('live.text', name, rect, ['', ''],
      { parameter_type: 2, parameter_enum: ['off', 'on'], parameter_mmax: 1, parameter_invisible: 2 },
      { mode: 1, text: label, texton: label });
  }

  // ----- скрипт и таблица шагов -----
  const v8 = object('v8 td3.js', 300, 300, 1, ['', ''], {
    filename: 'td3.js',
    saved_object_attributes: { parameter_enable: 0 },
    textfile: { filename: 'td3.js', flags: 0, embed: 0, autowatch: 1 },
  });
  const coll = object('coll', 300, 360, 1, ['', '', '', '']);
  connect(v8, 0, coll, 0);

  const thisDevice = object('live.thisdevice', 300, 220, 1, ['bang', 'int', 'int']);
  const sync = message('sync', 300, 250);
  connect(thisDevice, 0, sync, 0);
  connect(sync, 0, v8, 0);

  const config = message(
    'config baseNote 36 gate 0.5 slideOverlap 0.1 accentVelocity 120 normalVelocity 80', 400, 250);
  connect(config, 0, v8, 0);

  // ----- часы -> coll -> MIDI -----
  // Опрос по миллисекундам. metro в долях транспорта планирует тик на позицию в
  // песне и после прыжка лупа назад может её не дождаться.
  const metro = object(`metro ${CLOCK_MS}`, 20, 220, 2, ['bang']);
  const transport = object('transport', 20, 260, 2,
    ['int', 'int', 'float', 'float', 'float', '', 'int', 'float', '']);
  const sixteenth = object('expr int($f1 / 120.)', 20, 290, 1, ['']);
  const newStep = object('change -1', 20, 320, 1, ['', 'int', 'int']);
  const expr = object('expr $i1 % $i2 + 1', 20, 350, 2, ['']);
  const route = object('route -1', 300, 400, 2, ['', '']);
  const unpack = object('unpack 0 0 0.', 300, 440, 1, ['int', 'int', 'float']);
  const translate = object('translate ticks ms', 380, 480, 1, ['']);
  const makenote = object('makenote 80 100 @repeatmode 1', 300, 520, 3, ['float', 'float']);
  const pack = object('pack 0 0', 300, 560, 2, ['']);
  const midiformat = object('midiformat', 300, 600, 7, ['int', '']);
  const midiin = object('midiin', 200, 600, 1, ['int']);
  const midiout = object('midiout', 300, 640, 1, []);

  connect(metro, 0, transport, 0);
  connect(transport, 7, sixteenth, 0); // raw ticks
  connect(sixteenth, 0, newStep, 0);
  connect(newStep, 0, expr, 0); // дальше только при смене шестнадцатой
  connect(v8, 1, expr, 1); // длина паттерна
  connect(expr, 0, coll, 0);
  connect(coll, 0, route, 0);
  connect(route, 1, unpack, 0); // -1 (пауза) уходит в левый outlet и теряется
  connect(unpack, 0, makenote, 0);
  connect(unpack, 1, makenote, 1);
  connect(unpack, 2, translate, 0);
  connect(translate, 0, makenote, 2);
  connect(makenote, 0, pack, 0);
  connect(makenote, 1, pack, 1);
  connect(pack, 0, midiformat, 0);
  connect(midiformat, 0, midiout, 0);
  // Ноты с входа не должны уйти на TD-3, когда вход нужен для кика (Input не Off).
  const inputOpen = object('expr $i1 == 0', 200, 560, 1, ['int']);
  const passGate = object('gate 1 1', 200, 640, 2, ['']);
  connect(midiin, 0, passGate, 1);
  connect(passGate, 0, midiout, 0);
  connect(inputOpen, 0, passGate, 0);
  // Затвор закрылся: отпустить ноты, которые успели пройти (note-off уже не пройдёт).
  const closed = object('select 0', 280, 560, 2, ['bang', '']);
  const allOff = message('176, 123, 0', 280, 600);
  connect(inputOpen, 0, closed, 0);
  connect(closed, 0, allOff, 0);
  connect(allOff, 0, midiout, 0);

  // Удар кика: нота и velocity с входа + шаг такта и номер такта по транспорту
  // в момент удара. Шаг округляется к ближайшей шестнадцатой.
  const parse = object('midiparse', 200, 680, 1, ['', '', '', '', '', '', '']);
  const hit = object('t l b', 200, 710, 1, ['', 'bang']);
  const kickTransport = object('transport', 260, 740, 2,
    ['int', 'int', 'float', 'float', 'float', '', 'int', 'float', '']);
  const kickStep = object('expr int($f1 / 120. + 0.5) % 16', 260, 770, 1, ['int']);
  const kickBar = object('expr int(($f1 + 60.) / 1920.)', 360, 770, 1, ['int']);
  const hitSplit = object('unpack 0 0', 200, 740, 1, ['int', 'int']);
  const kickPack = object('pack 0 0 0 0', 200, 800, 4, ['']);
  const kickMessage = object('prepend kick', 200, 830, 1, ['']);
  connect(midiin, 0, parse, 0);
  connect(parse, 0, hit, 0);
  connect(hit, 1, kickTransport, 0); // сначала позиция (правый выход первым)
  connect(kickTransport, 7, kickStep, 0);
  connect(kickTransport, 7, kickBar, 0);
  connect(kickStep, 0, kickPack, 2);
  connect(kickBar, 0, kickPack, 3);
  connect(hit, 0, hitSplit, 0);
  connect(hitSplit, 0, kickPack, 0);
  connect(hitSplit, 1, kickPack, 1);
  connect(kickPack, 0, kickMessage, 0);
  connect(kickMessage, 0, v8, 0);

  // ----- пуск и остановка часов -----
  const plugsync = object('plugsync~', 20, 420, 1,
    ['int', 'int', 'int', 'float', 'list', 'float', 'float', 'int', 'int']);
  const change = object('change', 20, 460, 1, ['', 'int', 'int']);
  const sel = object('sel 0', 20, 500, 2, ['bang', '']);
  const stop = message('stop', 20, 540);
  const forget = message('set -1', 80, 500); // чтобы после Play сыграл и тот же шаг
  connect(plugsync, 0, change, 0);
  connect(change, 0, metro, 0);
  connect(change, 0, sel, 0);
  connect(sel, 0, forget, 0);
  connect(forget, 0, newStep, 0);
  connect(sel, 0, stop, 0);
  connect(stop, 0, makenote, 0);

  // ----- интерфейс -----
  function toScript(id, name, y) {
    const prepend = object(`prepend ui ${name}`, 900, y, 1, ['']);
    connect(id, 0, prepend, 0);
    connect(prepend, 0, v8, 0);
  }

  // CLR в нижней строке, подальше от RND: он стирает всё.
  const random = button('random', [PANEL_X, 124, 69, 18], 'RND');
  const clear = button('clear', [PANEL_X + 94, 150, 48, 16], 'CLR');
  const randomize = message('randomize', 400, 220);
  const clearMessage = message('clear', 480, 220);
  connect(random, 0, randomize, 0);
  connect(randomize, 0, v8, 0);
  connect(clear, 0, clearMessage, 0);
  connect(clearMessage, 0, v8, 0);

  comment('LENGTH', [PANEL_X, 149, 48, 18]);
  const length = control('live.numbox', 'pattern_length', [PANEL_X + 50, 150, 36, 16], ['', 'float'],
    stored(STEPS, { parameter_type: 1, parameter_mmin: 1, parameter_mmax: STEPS, parameter_unitstyle: 0 }));
  let row = 200;
  toScript(length, 'pattern_length', row);

  for (const [field, label] of Object.entries(ROW_LABELS)) {
    const middle = field === 'octaves' ? (OCTAVES_HEIGHT - 16) / 2 : -1;
    comment(label, [LABEL_X, ROWS[field] + middle, 38, 16], 2);
  }

  // ----- дорожки live.step -----
  // Как в Mono Sequencer: live.step с одним слоем extra1 (mode 4). Паттерн не
  // хранят (parameter_enable 0). Правка мышью: "changed" -> спросить все
  // значения -> в скрипт под именем дорожки.
  function lane(name, y, height, [min, max], patchX, extra) {
    const rect = [GRID_X, y, STEPS * COLUMN, height];
    const id = add({
      maxclass: 'live.step',
      varname: name,
      mode: 4,
      nseq: 1,
      pitch_active: 0,
      velocity_active: 0,
      duration_active: 0,
      extra2_active: 0,
      extra1_min: min,
      extra1_max: max,
      extra_thickness: 1,
      loopruler: 0,
      unitruler: 0,
      numinlets: 1,
      numoutlets: 5,
      outlettype: ['', '', '', '', ''],
      parameter_enable: 0,
      patching_rect: [patchX, 20, rect[2], rect[3]],
      presentation: 1,
      presentation_rect: rect,
      ...extra,
    });
    const router = object('route changed extra1', patchX, 100, 3, ['', '', '']);
    const ask = message('getextra1', patchX, 130);
    const send = object(`prepend ${name}`, patchX + 100, 130, 1, ['']);
    connect(id, 3, router, 0);
    connect(router, 0, ask, 0);
    connect(ask, 0, id, 0);
    connect(router, 1, send, 0);
    connect(send, 0, v8, 0);
    return id;
  }

  // цвета из Mono Sequencer; hbgcolor подсвечивает играющий шаг
  const STEP_COLORS = {
    stepcolor: [0.278431, 0.839216, 1, 1],
    stepcolor2: [0.24247, 0.760542, 1, 1],
  };

  // ----- дорожка PITCH: своя отрисовка в v8ui -----
  // Размеры в patching и presentation должны совпадать, иначе мышь врёт.
  comment('PITCH', [LABEL_X, ROWS.bars + 21, 38, 16], 2);
  const barsRect = [GRID_X, ROWS.bars, STEPS * COLUMN, BARS_HEIGHT];
  const pitch = add({
    maxclass: 'v8ui',
    varname: 'pitch',
    filename: 'td3pitch.js',
    textfile: { filename: 'td3pitch.js', flags: 0, embed: 0, autowatch: 1 },
    border: 0,
    numinlets: 1,
    numoutlets: 1,
    outlettype: [''],
    parameter_enable: 0,
    patching_rect: [1100, 20, barsRect[2], barsRect[3]],
    presentation: 1,
    presentation_rect: barsRect,
  });
  const toBars = object('prepend bars', 1100, 100, 1, ['']);
  connect(pitch, 0, toBars, 0);
  connect(toBars, 0, v8, 0);

  // как дорожка октав в Mono Sequencer: знаковая, от средней линии
  const octaves = lane('octaves', ROWS.octaves, OCTAVES_HEIGHT, [-1, 1], 2300, {
    ...STEP_COLORS,
    extra1_signed: 1,
    bgcolor: [0.094118, 0.113725, 0.137255, 0],
    bgcolor2: [0.094118, 0.113725, 0.137255, 1],
    hbgcolor: [1, 1, 1, 0.2],
  });
  const gates = lane('gates', ROWS.gates, GATES_HEIGHT, [0, 1], 1700, {
    ...STEP_COLORS,
    bgcolor: [0, 0, 0, 1],
    bgcolor2: [0.301961, 0.337255, 0.403922, 1],
    hbgcolor: [1, 1, 1, 0.48],
  });

  // ----- позиция секвенсора -----
  // live.step: "set n" отмечает шаг, "reset" снимает. v8ui: "cursor n", 0 - убрать.
  const playhead = object('prepend set', 120, 340, 1, ['']);
  const viewCursor = object('prepend cursor', 200, 340, 1, ['']);
  const unmark = message('reset', 80, 540);
  const uncursor = message('cursor 0', 140, 540);
  connect(expr, 0, playhead, 0);
  connect(expr, 0, viewCursor, 0);
  connect(viewCursor, 0, pitch, 0);
  connect(sel, 0, unmark, 0);
  connect(sel, 0, uncursor, 0);
  connect(uncursor, 0, pitch, 0);
  for (const id of [octaves, gates]) {
    connect(playhead, 0, id, 0);
    connect(unmark, 0, id, 0);
  }

  // ----- панель генератора -----
  comment('ROOT', [PANEL_X, 0, 40, 14]);
  comment('SCALE', [PANEL_X + 43, 0, 80, 14]);
  toScript(choice('gen_root', [PANEL_X, 14, 40, 15], 'Root', ROOTS, 0), 'gen_root', 2000);
  toScript(choice('gen_scale', [PANEL_X + 43, 14, 80, 15], 'Scale', SCALES, SCALES.indexOf('Min Pent')),
    'gen_scale', 2024);
  comment('RHYTHM', [PANEL_X, 67, 48, 18]);
  toScript(choice('gen_rhythm', [PANEL_X + 48, 68, 94, 15], 'Rhythm', RHYTHMS, 0), 'gen_rhythm', 2030);
  // Input: откуда генератор берёт кик, LEARN запоминает его с входа дорожки
  comment('INPUT', [PANEL_X, 85, 40, 18]);
  const input = choice('gen_input', [PANEL_X + 42, 86, 62, 15], 'Input', INPUTS, 0);
  toScript(input, 'gen_input', 2036);
  comment('KICK', [PANEL_X, 103, 40, 18]);
  toScript(choice('gen_kicknote', [PANEL_X + 42, 104, 100, 15], 'Kick Note', KICK_NOTES,
    Rhythms.KICK_NOTES.indexOf(36)), 'gen_kicknote', 2040);
  connect(input, 0, inputOpen, 0);
  toScript(lamp('kick_learn', [PANEL_X + 106, 86, 36, 15], 'LEARN'), 'kick_learn', 2042);
  toScript(control('live.numbox', 'kick_mask', null, ['', 'float'],
    stored(0, { parameter_type: 1, parameter_mmin: 0, parameter_mmax: 65535, parameter_unitstyle: 0 })),
  'kick_mask', 2048 + 6 * 24);
  [
    ['gen_density', 'Density', 'DENS', 70], ['gen_accent', 'Accent', 'ACCENT', 25],
    ['gen_slide', 'Slide', 'SLIDE', 20], ['gen_octave', 'Octave', 'OCTAVE', 20],
    ['gen_tie', 'Tie', 'TIE', 10], ['mut_amount', 'Mut Amt', 'MUTATE', 20],
  ].forEach(([name, long, label, percent], i) => {
    const rect = [DIAL_X + (i % 2) * 48, 6 + Math.floor(i / 2) * 54, 46, 48];
    toScript(dial(name, rect, long, label, percent), name, 2048 + i * 24);
  });
  // "?" - подсказка по ладу, после загрузки всегда закрыта
  const help = lamp('scale_help', [PANEL_X + 125, 14, 17, 15], '?');
  toScript(help, 'scale_help', 2800);
  const mutate = button('mutate', [PANEL_X + 73, 124, 69, 18], 'MUTATE');
  const mutateMessage = message('mutate', 560, 220);
  // Маска лада в два ряда. Видимые кнопки показывают и принимают щелчки, сама
  // маска хранится в скрытых mask_*.
  DEGREES.forEach((degree, i) => {
    const key = lamp(`key_${i}`,
      [PANEL_X + (i % 6) * 24, 32 + Math.floor(i / 6) * 18, 22, 15], degree);
    toScript(key, `key_${i}`, 2200 + i * 24);
    const stored = toggle(`mask_${i}`, null, degree, DEFAULT_MASK.includes(i) ? 1 : 0);
    toScript(stored, `mask_${i}`, 2500 + i * 24);
  });
  connect(mutate, 0, mutateMessage, 0);
  connect(mutateMessage, 0, v8, 0);

  for (let step = 1; step <= STEPS; step++) {
    const x = GRID_X + (step - 1) * COLUMN;
    const rect = (field) => [x, ROWS[field], COLUMN - 2, 15];
    toScript(menu(`note_${step}`, rect('note'), NOTES, 0), `note_${step}`, (row += 24));
    // октава хранится здесь, а редактируется дорожкой octaves, поэтому не в окне
    toScript(menu(`oct_${step}`, null, OCTAVES, 1), `oct_${step}`, (row += 24));
    for (const [field, label] of Object.entries(TOGGLES)) {
      const name = `${field}_${step}`;
      toScript(toggle(name, rect(field), label, 0), name, (row += 24));
    }
    // пауза хранится здесь, а редактируется дорожкой gates, поэтому не в окне
    toScript(toggle(`rest_${step}`, null, 'RST', 1), `rest_${step}`, (row += 24));
  }

  return {
    fileversion: 1,
    appversion: { major: 9, minor: 1, revision: 5, architecture: 'x64', modernui: 1 },
    classnamespace: 'box',
    rect: [65, 100, 1000, 720],
    openrect: [0, 0, 0, 169],
    openinpresentation: 1,
    default_fontsize: 10,
    default_fontface: 0,
    default_fontname: 'Arial Bold',
    gridonopen: 1,
    gridsize: [8, 8],
    devicewidth: GRID_X + STEPS * COLUMN + 6,
    boxes,
    lines,
    parameters,
    dependency_cache: [],
    latency: 0,
    project: {
      version: 1,
      creationdate: 3590052786,
      modificationdate: 3590052786,
      viewrect: [0, 0, 300, 500],
      autoorganize: 1,
      hideprojectwindow: 1,
      showdependencies: 1,
      autolocalize: 0,
      contents: { patchers: {} },
      layout: {},
      searchpath: {},
      detailsvisible: 0,
      amxdtype: 1835887981, // 'mmmm' - MIDI effect
      readonly: 0,
      devpathtype: 0,
      devpath: '.',
      sortmode: 0,
      viewmode: 0,
    },
    autosave: 0,
  };
}

function uint32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}

// 'ampf' 4 'mmmm' 'meta' 4 0 'ptch' <длина> <JSON> '\n' NUL
function buildAmxd() {
  const json = Buffer.from(JSON.stringify({ patcher: buildPatcher() }, null, '\t') + '\n\0', 'utf8');
  return Buffer.concat([
    Buffer.from('ampf'), uint32(4), Buffer.from('mmmm'),
    Buffer.from('meta'), uint32(4), uint32(0),
    Buffer.from('ptch'), uint32(json.length), json,
  ]);
}

if (require.main === module) {
  fs.writeFileSync(OUT, buildAmxd());
  console.log(`built ${path.relative(process.cwd(), OUT)}`);
}

module.exports = { buildPatcher, buildAmxd };
