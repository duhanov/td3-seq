// Собрано из src/ командой "npm run build". Не редактировать.

// ===== src/pattern.js =====
// Модель паттерна TD-3. Все функции чистые: входной паттерн не меняется.
// ES5 без import/require: файл должен работать в объектах js и v8 внутри Max.
//
// Шаг:     { note: 0..12, octUp, octDown, accent, slide, rest, tie }
// Паттерн: { length: 1..16, steps: [16 шагов] }
// Индексы шагов с нуля. Шаги за пределами length хранятся, но не играют.

var Pattern = (function () {
  var MAX_STEPS = 16;
  var MAX_NOTE = 12;
  var MIN_PITCH = -12; // note 0 + octDown
  var MAX_PITCH = 24;  // note 12 + octUp
  var FLAGS = ['octUp', 'octDown', 'accent', 'slide', 'rest', 'tie'];

  var RANDOM_DEFAULTS = {
    accentDensity: 0.25,
    slideDensity: 0.2,
    restDensity: 0.2,
    tieDensity: 0.1,
    octUpDensity: 0.15,
    octDownDensity: 0.15
  };

  function isInteger(v) {
    return typeof v === 'number' && isFinite(v) && Math.floor(v) === v;
  }

  function checkInteger(name, v, min, max) {
    if (!isInteger(v) || v < min || v > max) {
      throw new Error(name + ' must be an integer ' + min + '..' + max + ', got ' + v);
    }
  }

  function checkAnyInteger(name, v) {
    if (!isInteger(v)) {
      throw new Error(name + ' must be an integer, got ' + v);
    }
  }

  function checkKeys(what, options, allowed) {
    Object.keys(options).forEach(function (key) {
      if (allowed.indexOf(key) === -1) {
        throw new Error('unknown ' + what + ' option: ' + key);
      }
    });
  }

  // Max передаёт флаги числами 0/1, поэтому принимаем и их.
  function toFlag(name, v) {
    if (v === true || v === 1) return true;
    if (v === false || v === 0) return false;
    throw new Error(name + ' must be true/false or 1/0, got ' + v);
  }

  function emptyStep() {
    return {
      note: 0,
      octUp: false,
      octDown: false,
      accent: false,
      slide: false,
      rest: true,
      tie: false
    };
  }

  function copyStep(s) {
    return {
      note: s.note,
      octUp: s.octUp,
      octDown: s.octDown,
      accent: s.accent,
      slide: s.slide,
      rest: s.rest,
      tie: s.tie
    };
  }

  function copy(pattern) {
    return { length: pattern.length, steps: pattern.steps.map(copyStep) };
  }

  // Пустой паттерн: все 16 шагов - паузы.
  function create(length) {
    if (length === undefined) length = MAX_STEPS;
    checkInteger('length', length, 1, MAX_STEPS);
    var steps = [];
    for (var i = 0; i < MAX_STEPS; i++) steps.push(emptyStep());
    return { length: length, steps: steps };
  }

  // Очищает все 16 шагов, длину сохраняет.
  function clear(pattern) {
    return create(pattern.length);
  }

  function setLength(pattern, length) {
    checkInteger('length', length, 1, MAX_STEPS);
    var out = copy(pattern);
    out.length = length;
    return out;
  }

  // changes - любые поля шага. octUp и octDown взаимоисключающие.
  // Если шаг был паузой и в него вносят ноту, старые октавные флаги сбрасываются:
  // их не видно, и новая нота не должна получить их по наследству.
  function setStep(pattern, index, changes) {
    checkInteger('index', index, 0, MAX_STEPS - 1);
    var out = copy(pattern);
    var step = out.steps[index];
    if (step.rest && changes.note !== undefined) {
      step.octUp = false;
      step.octDown = false;
    }
    Object.keys(changes).forEach(function (key) {
      if (key === 'note') {
        checkInteger('note', changes.note, 0, MAX_NOTE);
        step.note = changes.note;
      } else if (FLAGS.indexOf(key) !== -1) {
        step[key] = toFlag(key, changes[key]);
      } else {
        throw new Error('unknown step field: ' + key);
      }
    });
    if (step.octUp && step.octDown) {
      var setsUp = changes.octUp !== undefined && toFlag('octUp', changes.octUp);
      var setsDown = changes.octDown !== undefined && toFlag('octDown', changes.octDown);
      if (setsUp && setsDown) throw new Error('octUp and octDown cannot both be set');
      if (setsUp) step.octDown = false;
      else step.octUp = false;
    }
    return out;
  }

  // Высота шага в полутонах относительно нижней C без октавных флагов: -12..24.
  function stepPitch(step) {
    return step.note + (step.octUp ? 12 : 0) - (step.octDown ? 12 : 0);
  }

  // 'fold' переносит на октаву внутрь диапазона, 'clamp' прижимает к краю.
  function limitPitch(pitch, outOfRange) {
    if (outOfRange === 'clamp') {
      return Math.max(MIN_PITCH, Math.min(MAX_PITCH, pitch));
    }
    while (pitch > MAX_PITCH) pitch -= 12;
    while (pitch < MIN_PITCH) pitch += 12;
    return pitch;
  }

  function checkOutOfRange(options) {
    var mode = options && options.outOfRange !== undefined ? options.outOfRange : 'fold';
    if (mode !== 'fold' && mode !== 'clamp') {
      throw new Error("outOfRange must be 'fold' or 'clamp', got " + mode);
    }
    return mode;
  }

  // Приводит огромный сдвиг к небольшому с тем же результатом: дальше 48
  // полутонов любая нота уже вне диапазона, важен только остаток от 12.
  function normalizeShift(delta) {
    if (Math.abs(delta) <= 48) return delta;
    return (delta < 0 ? -1 : 1) * (48 + (Math.abs(delta) % 12));
  }

  // Меняет высоту шага. Октавный флаг сохраняется, пока нота помещается в 0..12.
  function shiftStep(step, delta, outOfRange) {
    var out = copyStep(step);
    if (delta === 0) return out;
    var pitch = limitPitch(stepPitch(step) + normalizeShift(delta), outOfRange);
    var octave = (step.octUp ? 1 : 0) - (step.octDown ? 1 : 0);
    var note = pitch - 12 * octave;
    if (note < 0 || note > MAX_NOTE) {
      octave = pitch < 0 ? -1 : (pitch > MAX_NOTE ? 1 : 0);
      note = pitch - 12 * octave;
    }
    out.note = note;
    out.octUp = octave === 1;
    out.octDown = octave === -1;
    return out;
  }

  // Транспонирует все 16 шагов на semitones полутонов.
  function transpose(pattern, semitones, options) {
    checkAnyInteger('semitones', semitones);
    checkKeys('transpose', options || {}, ['outOfRange']);
    var mode = checkOutOfRange(options);
    var out = copy(pattern);
    out.steps = out.steps.map(function (s) {
      return shiftStep(s, semitones, mode);
    });
    return out;
  }

  // Круговой сдвиг шагов в пределах длины. n > 0 вправо (позже), n < 0 влево.
  function rotate(pattern, n) {
    checkAnyInteger('n', n);
    var out = copy(pattern);
    var len = pattern.length;
    var shift = n % len; // сначала остаток, иначе большое n теряет точность
    for (var i = 0; i < len; i++) {
      var to = (((i + shift) % len) + len) % len;
      out.steps[to] = copyStep(pattern.steps[i]);
    }
    return out;
  }

  // Транспонирует count случайных разных шагов на delta полутонов.
  // Выбираются только звучащие шаги (не rest и не tie) в пределах длины.
  // options.includeSilent = true - выбирать из всех шагов в пределах длины.
  // options.random - генератор [0, 1), по умолчанию Math.random.
  function nudge(pattern, count, delta, options) {
    options = options || {};
    checkInteger('count', count, 0, MAX_STEPS);
    checkAnyInteger('delta', delta);
    checkKeys('nudge', options, ['outOfRange', 'includeSilent', 'random']);
    var mode = checkOutOfRange(options);
    var random = options.random || Math.random;
    var candidates = [];
    for (var i = 0; i < pattern.length; i++) {
      var s = pattern.steps[i];
      if (options.includeSilent || (!s.rest && !s.tie)) candidates.push(i);
    }
    var out = copy(pattern);
    var picks = Math.min(count, candidates.length);
    for (var k = 0; k < picks; k++) {
      var j = Math.floor(random() * candidates.length);
      var index = candidates.splice(j, 1)[0];
      out.steps[index] = shiftStep(out.steps[index], delta, mode);
    }
    return out;
  }

  // Заполняет шаги в пределах длины. Плотность - вероятность на шаг, 0..1.
  function randomize(pattern, options) {
    options = options || {};
    var d = {};
    Object.keys(RANDOM_DEFAULTS).forEach(function (key) {
      var v = options[key] !== undefined ? options[key] : RANDOM_DEFAULTS[key];
      if (typeof v !== 'number' || !(v >= 0 && v <= 1)) {
        throw new Error(key + ' must be 0..1, got ' + v);
      }
      d[key] = v;
    });
    checkKeys('randomize', options, Object.keys(RANDOM_DEFAULTS).concat('random'));
    if (d.octUpDensity + d.octDownDensity > 1) {
      throw new Error('octUpDensity + octDownDensity must not exceed 1');
    }
    var random = options.random || Math.random;
    var out = copy(pattern);
    for (var i = 0; i < out.length; i++) {
      var step = emptyStep();
      step.note = Math.floor(random() * (MAX_NOTE + 1));
      var oct = random();
      step.octUp = oct < d.octUpDensity;
      step.octDown = !step.octUp && oct < d.octUpDensity + d.octDownDensity;
      step.accent = random() < d.accentDensity;
      step.slide = random() < d.slideDensity;
      step.rest = random() < d.restDensity;
      // tie имеет смысл только после звучащего шага
      var tie = random() < d.tieDensity;
      step.tie = tie && !step.rest && i > 0 && !out.steps[i - 1].rest;
      out.steps[i] = step;
    }
    return out;
  }

  return {
    MAX_STEPS: MAX_STEPS,
    create: create,
    clear: clear,
    setLength: setLength,
    setStep: setStep,
    stepPitch: stepPitch,
    transpose: transpose,
    rotate: rotate,
    nudge: nudge,
    randomize: randomize
  };
})();

// ===== src/midi.js =====
// Паттерн -> MIDI-события одного прохода: { step, time, note, velocity, duration }.
// time и duration в тех же единицах, что config.stepLength (по умолчанию тики Max,
// 480 на четверть, то есть 120 на шестнадцатую).
// Зависит от Pattern (pattern.js идёт раньше при сборке).

var Midi = (function () {
  var DEFAULTS = {
    stepLength: 120,       // длина шага
    gate: 0.5,             // длина обычной ноты, доля шага
    slideOverlap: 0.1,     // насколько slide-нота заходит на следующую, доля шага
    normalVelocity: 80,
    accentVelocity: 120,
    baseNote: 36,          // MIDI-нота для note 0 без октавных флагов
    loop: true,            // паттерн зациклен: slide и tie переходят через конец
    samePitchSlide: 'merge', // 'merge' - одна длинная нота, 'retrigger' - две обычные
    tieSlideFrom: 'any'    // чей slide у связки нота+tie: 'any', 'head', 'last'
  };

  function checkNumber(name, v, ok, rule) {
    if (typeof v !== 'number' || !isFinite(v) || !ok) {
      throw new Error(name + ' must be ' + rule + ', got ' + v);
    }
  }

  function checkChoice(name, v, choices) {
    if (choices.indexOf(v) === -1) {
      throw new Error(name + ' must be one of ' + choices.join(', ') + ', got ' + v);
    }
  }

  function resolveConfig(config) {
    var c = {};
    Object.keys(DEFAULTS).forEach(function (key) { c[key] = DEFAULTS[key]; });
    Object.keys(config || {}).forEach(function (key) {
      if (!DEFAULTS.hasOwnProperty(key)) throw new Error('unknown config key: ' + key);
      if (config[key] !== undefined) c[key] = config[key];
    });
    checkNumber('stepLength', c.stepLength, c.stepLength > 0, '> 0');
    checkNumber('gate', c.gate, c.gate > 0 && c.gate < 1, 'between 0 and 1 (exclusive)');
    checkNumber('slideOverlap', c.slideOverlap,
      c.slideOverlap > 0 && c.slideOverlap < c.gate, '> 0 and less than gate');
    ['normalVelocity', 'accentVelocity'].forEach(function (key) {
      var v = c[key];
      checkNumber(key, v, v >= 1 && v <= 127 && Math.floor(v) === v, 'an integer 1..127');
    });
    // высота шага -12..24, результат должен остаться в 0..127
    checkNumber('baseNote', c.baseNote,
      c.baseNote >= 12 && c.baseNote <= 103 && Math.floor(c.baseNote) === c.baseNote,
      'an integer 12..103');
    checkChoice('loop', c.loop, [true, false, 1, 0]);
    c.loop = !!c.loop;
    checkChoice('samePitchSlide', c.samePitchSlide, ['merge', 'retrigger']);
    checkChoice('tieSlideFrom', c.tieSlideFrom, ['any', 'head', 'last']);
    return c;
  }

  function startsNote(step) {
    return !step.rest && !step.tie;
  }

  function continuesNote(step) {
    return !step.rest && step.tie;
  }

  // Связка: шаг с нотой плюс идущие за ним tie-шаги.
  function collectNotes(pattern, c) {
    var len = pattern.length;
    var notes = [];
    for (var i = 0; i < len; i++) {
      var head = pattern.steps[i];
      if (!startsNote(head)) continue;
      var last = head;
      var anySlide = head.slide;
      var span = 1;
      while (span < len && (c.loop || i + span < len)) {
        var next = pattern.steps[(i + span) % len];
        if (!continuesNote(next)) break;
        last = next;
        anySlide = anySlide || next.slide;
        span++;
      }
      var slide = c.tieSlideFrom === 'head' ? head.slide
        : c.tieSlideFrom === 'last' ? last.slide
        : anySlide;
      notes.push({
        step: i,
        span: span,
        slide: slide,
        note: c.baseNote + Pattern.stepPitch(head),
        velocity: head.accent ? c.accentVelocity : c.normalVelocity
      });
    }
    return notes;
  }

  // Начинается ли нота notes[k+1] ровно там, где кончается связка notes[k].
  function followingNote(notes, k, len, loop) {
    var n = notes[k];
    var end = n.step + n.span;
    if (k + 1 < notes.length) {
      return notes[k + 1].step === end ? notes[k + 1] : null;
    }
    return loop && notes[0].step === end % len ? notes[0] : null;
  }

  // Два note-on одной высоты внахлёст в MIDI не работают: note-off первой
  // погасит вторую. Поэтому slide на ту же высоту обрабатывается отдельно.
  // Через границу цикла ноты не склеиваются, там всегда retrigger.
  function mergeSamePitch(notes) {
    var out = [];
    notes.forEach(function (n) {
      var prev = out[out.length - 1];
      if (prev && prev.slide && prev.note === n.note && prev.step + prev.span === n.step) {
        prev.span += n.span;
        prev.slide = n.slide;
      } else {
        out.push(n);
      }
    });
    return out;
  }

  function toMidiEvents(pattern, config) {
    var c = resolveConfig(config);
    var notes = collectNotes(pattern, c);
    if (c.samePitchSlide === 'merge') notes = mergeSamePitch(notes);
    return notes.map(function (n, k) {
      var next = n.slide ? followingNote(notes, k, pattern.length, c.loop) : null;
      var overlaps = next !== null && next.note !== n.note;
      var steps = overlaps ? n.span + c.slideOverlap : n.span - 1 + c.gate;
      return {
        step: n.step,
        time: n.step * c.stepLength,
        note: n.note,
        velocity: n.velocity,
        duration: steps * c.stepLength
      };
    });
  }

  return {
    DEFAULTS: DEFAULTS,
    toMidiEvents: toMidiEvents
  };
})();

// ===== src/td3sysex.js =====
// Паттерн -> SysEx TD-3. Заглушка до этапа 3.
// Формат нельзя придумывать: сначала разобрать код из vendor/.

// ===== src/max.js =====
// Обвязка для объектов v8 / js в Max for Live. Идёт последней при сборке.
//
// JavaScript в Max всегда работает в низкоприоритетном потоке, поэтому он не
// стоит на пути нот: после каждой команды скрипт заливает таблицу шагов в coll,
// а играют её объекты Max. Номера шагов в сообщениях Max: 1..16.
//
// Outlet 0 (в coll): 16 списков "шаг нота velocity длительность(тики)";
//                    молчащий шаг: "шаг -1 0 0".
// Outlet 1:          длина паттерна.
//
// Интерфейс девайса (scripts/device.js) - объекты live.* с именами
// "<поле>_<шаг>" и "pattern_length". Они и хранят паттерн в Live-сете:
//   интерфейс -> скрипт: сообщение "ui <имя> <значение>";
//   скрипт -> интерфейс: "set" в объект по имени (без вывода из объекта).
// Дорожки интерфейса паттерн не хранят:
//   "pitch"   - v8ui (ui/td3pitch.js), столбики высот; после каждого изменения
//               получает "steps ..." с цветами, правку мышью шлёт как "bars ...";
//   "octaves" - live.step для скрытых меню oct_* (-1 вниз, 0, 1 вверх);
//   "gates"   - live.step PLAY для скрытых rest_* (1 = играет, 0 = пауза).

inlets = 1;
outlets = 2;
autowatch = 1;

var jsthisRef = this; // patcher берём отсюда позже: в глобальном коде его ещё нет

var Device = (function () {
  var FIELDS = ['note', 'oct', 'accent', 'slide', 'tie', 'rest'];
  var pattern = Pattern.create();
  var config = {};
  var quiet = false; // во время sync таблица выдаётся один раз в конце
  var dimmed = [];   // на каких шагах кнопка ACC сейчас затемнена

  function control(name) {
    return jsthisRef.patcher ? jsthisRef.patcher.getnamed(name) : null;
  }

  // Значение для объекта интерфейса. Меню октавы: 0 вниз, 1 нет, 2 вверх.
  function uiValue(step, field) {
    if (field === 'note') return step.note;
    if (field === 'oct') return step.octUp ? 2 : (step.octDown ? 0 : 1);
    return step[field] ? 1 : 0;
  }

  // Дорожки live.step. Значения лежат в слое extra1.
  function showLane(name, valueOf) {
    var lane = control(name);
    if (!lane) return;
    var args = ['extra1', 1]; // с первого шага
    pattern.steps.forEach(function (step) { args.push(valueOf(step)); });
    lane.message.apply(lane, args);
  }

  function showGates() {
    showLane('gates', function (step) { return step.rest ? 0 : 1; });
  }

  function showOctaves() {
    showLane('octaves', function (step) { return uiValue(step, 'oct') - 1; });
  }

  // все значения дорожки после правки мышью
  function laneValues(values) {
    if (values.length < Pattern.MAX_STEPS) {
      throw new Error('expected ' + Pattern.MAX_STEPS + ' values, got ' + values.length);
    }
    return values.slice(0, Pattern.MAX_STEPS).map(function (v) {
      if (typeof v !== 'number' || !isFinite(v)) throw new Error('bad lane value: ' + v);
      return v;
    });
  }

  // values - "нота + 1" всех столбиков после правки мышью
  function applyBars(values) {
    laneValues(values).forEach(function (v, i) {
      var note = Math.max(0, Math.min(12, Math.round(v) - 1));
      var step = pattern.steps[i];
      if (note === step.note) return;
      pattern = Pattern.setStep(pattern, i,
        { note: note, octUp: step.octUp, octDown: step.octDown });
      var menu = control('note_' + (i + 1));
      if (menu) menu.message('set', note);
    });
  }

  function applyGates(values) {
    laneValues(values).forEach(function (v, i) {
      var rest = !(v > 0);
      if (rest === pattern.steps[i].rest) return;
      pattern = Pattern.setStep(pattern, i, { rest: rest });
      var stored = control('rest_' + (i + 1));
      if (stored) stored.message('set', rest ? 1 : 0);
    });
  }

  function applyOctaves(values) {
    laneValues(values).forEach(function (v, i) {
      var octave = Math.max(-1, Math.min(1, Math.round(v)));
      if (octave === uiValue(pattern.steps[i], 'oct') - 1) return;
      pattern = Pattern.setStep(pattern, i,
        { octUp: octave === 1, octDown: octave === -1 });
      var stored = control('oct_' + (i + 1));
      if (stored) stored.message('set', octave + 1);
    });
  }

  // У шага с tie нет своего note-on, поэтому акцент на нём не работает:
  // кнопка ACC затемняется. Значение акцента при этом сохраняется.
  function showAccents() {
    pattern.steps.forEach(function (step, i) {
      var button = control('accent_' + (i + 1));
      if (!button) return;
      var wasDimmed = dimmed[i];
      dimmed[i] = step.tie;
      button.message('active', step.tie ? 0 : 1);
      // пока кнопка была неактивна, она ничего не присылала: перечитать
      if (wasDimmed && !step.tie) button.message('outputvalue');
    });
  }

  function show() {
    showOctaves();
    showGates();
    var length = control('pattern_length');
    if (length) length.message('set', pattern.length);
    pattern.steps.forEach(function (step, i) {
      FIELDS.forEach(function (field) {
        var obj = control(field + '_' + (i + 1));
        if (obj) obj.message('set', uiValue(step, field));
      });
    });
    showAccents(); // только после записи значений в кнопки
  }

  // Значение из интерфейса пишется как есть. Все поля независимы, поэтому
  // порядок, в котором Live восстанавливает их из сета, не важен.
  function applyControl(name, value) {
    if (name === 'pattern_length') {
      pattern = Pattern.setLength(pattern, value);
      return;
    }
    var match = /^([a-z]+)_([0-9]+)$/.exec(name);
    var field = match ? match[1] : '';
    var index = match ? Number(match[2]) - 1 : -1;
    if (FIELDS.indexOf(field) === -1 || !(index >= 0 && index < Pattern.MAX_STEPS)) {
      throw new Error('unknown control: ' + name);
    }
    var step = pattern.steps[index];
    var changes = {};
    if (field === 'note') {
      // октаву передаём явно: она видна в интерфейсе и не должна сбрасываться
      changes = { note: value, octUp: step.octUp, octDown: step.octDown };
    } else if (field === 'oct') {
      if (value !== 0 && value !== 1 && value !== 2) {
        throw new Error('oct must be 0, 1 or 2, got ' + value);
      }
      changes = { octUp: value === 2, octDown: value === 0 };
    } else {
      changes[field] = value;
    }
    pattern = Pattern.setStep(pattern, index, changes);
  }

  // "ключ значение ключ значение ..." -> объект
  function pairs(args) {
    if (args.length % 2 !== 0) throw new Error('expected name/value pairs');
    var out = {};
    for (var i = 0; i < args.length; i += 2) out[args[i]] = args[i + 1];
    return out;
  }

  // Что на самом деле звучит на каждом шаге - из тех же событий, что и MIDI.
  // owner[i] - с какого шага началась нота, звучащая на шаге i (-1 - тишина).
  // slides[i] - с шага i нота действительно скользит в следующую.
  function analyze(events) {
    var length = pattern.length;
    var loop = config.loop === undefined || !!config.loop;
    var owner = [];
    var slides = [];
    var heads = {};
    for (var i = 0; i < Pattern.MAX_STEPS; i++) owner.push(-1);
    events.forEach(function (e) { heads[e.step] = true; });
    events.forEach(function (e) {
      for (var k = 1; k * Midi.DEFAULTS.stepLength < e.duration; k++) {
        var at = e.step + k;
        if (at >= length) {
          if (!loop) break;
          at %= length;
        }
        if (heads[at]) slides[(at + length - 1) % length] = true;
        else owner[at] = e.step;
      }
    });
    events.forEach(function (e) { owner[e.step] = e.step; });
    return { owner: owner, slides: slides };
  }

  // Флаги столбика, см. FLAG в ui/td3pitch.js
  function showPitch(events) {
    var view = control('pitch');
    if (!view) return;
    var sound = analyze(events);
    var args = ['steps', pattern.length];
    pattern.steps.forEach(function (step, i) {
      var from = sound.owner[i];
      var silent = from === -1;
      var held = !silent && from !== i;
      var locked = held && step.tie; // своей высоты у такого шага не слышно
      var flags = (!silent && !held && step.accent ? 1 : 0)
        + (held ? 2 : 0)
        + (sound.slides[i] ? 4 : 0)
        + (silent ? 8 : 0)
        + (locked ? 16 : 0);
      var shown = held ? pattern.steps[from].note : step.note;
      args.push(step.note, shown, flags, from);
    });
    view.message.apply(view, args);
  }

  function emit() {
    var events = Midi.toMidiEvents(pattern, config);
    var rows = [];
    var i;
    for (i = 0; i < Pattern.MAX_STEPS; i++) rows.push([i + 1, -1, 0, 0]);
    events.forEach(function (e) {
      rows[e.step] = [e.step + 1, e.note, e.velocity, e.duration];
    });
    outlet(1, pattern.length); // правый outlet первым, как принято в Max
    for (i = 0; i < rows.length; i++) outlet(0, rows[i]);
    showPitch(events);
  }

  // Выполняет команду и выдаёт таблицу. При ошибке состояние не меняется.
  // updateUi - показать новый паттерн в интерфейсе.
  function run(name, command, updateUi) {
    try {
      command();
      if (updateUi) show();
      if (!quiet) emit();
    } catch (e) {
      error('td3 ' + name + ': ' + e.message + '\n');
    }
  }

  return {
    ui: function (name, value) {
      run('ui', function () {
        applyControl(name, value);
        if (!quiet && name.indexOf('rest_') === 0) showGates();
        if (!quiet && name.indexOf('oct_') === 0) showOctaves();
        if (!quiet && name.indexOf('tie_') === 0) showAccents();
      });
    },
    bars: function (values) {
      run('bars', function () {
        applyBars(values);
      });
    },
    gates: function (values) {
      run('gates', function () {
        applyGates(values);
      });
    },
    octaves: function (values) {
      run('octaves', function () {
        applyOctaves(values);
      });
    },
    // Читает все значения из интерфейса. В хранящие объекты ничего не пишет,
    // иначе пустой паттерн затёр бы сохранённый. Можно вызывать повторно.
    // Не bang: он переключает кнопки live.text.
    sync: function () {
      var names = ['pattern_length'];
      for (var i = 1; i <= Pattern.MAX_STEPS; i++) {
        FIELDS.forEach(function (field) { names.push(field + '_' + i); });
      }
      quiet = true;
      names.forEach(function (name) {
        var obj = control(name);
        if (obj) obj.message('outputvalue');
      });
      quiet = false;
      run('sync', function () {
        ['octaves', 'gates'].forEach(function (name) {
          var lane = control(name);
          if (lane) lane.message('nstep', Pattern.MAX_STEPS);
        });
        showOctaves();
        showGates();
        showAccents();
      });
    },
    refresh: function () {
      run('bang', function () {});
    },
    setStep: function (args) {
      run('setstep', function () {
        var step = args[0];
        if (!(step >= 1 && step <= Pattern.MAX_STEPS && Math.floor(step) === step)) {
          throw new Error('step must be 1..16, got ' + step);
        }
        if (args.length < 3) throw new Error('usage: setstep <step> <field> <value> [<field> <value>]');
        pattern = Pattern.setStep(pattern, step - 1, pairs(args.slice(1)));
      }, true);
    },
    setLength: function (length) {
      run('setlength', function () {
        pattern = Pattern.setLength(pattern, length);
      }, true);
    },
    clear: function () {
      run('clear', function () {
        pattern = Pattern.clear(pattern);
      }, true);
    },
    randomize: function (args) {
      run('randomize', function () {
        var options = pairs(args);
        if (options.random !== undefined) throw new Error('unknown randomize option: random');
        pattern = Pattern.randomize(pattern, options);
      }, true);
    },
    configure: function (args) {
      run('config', function () {
        var changes = pairs(args);
        // часы в патче считают шаг равным 120 тикам
        if (changes.stepLength !== undefined) {
          throw new Error('stepLength is fixed by the patch clock');
        }
        var next = {};
        Object.keys(config).forEach(function (key) { next[key] = config[key]; });
        Object.keys(changes).forEach(function (key) { next[key] = changes[key]; });
        Midi.toMidiEvents(pattern, next); // проверка до сохранения
        config = next;
      });
    }
  };
})();

// Обработчики сообщений Max: имя функции = имя сообщения.
function bang() {
  Device.refresh();
}

function ui(name, value) {
  Device.ui(name, value);
}

function bars() {
  Device.bars(Array.prototype.slice.call(arguments));
}

function gates() {
  Device.gates(Array.prototype.slice.call(arguments));
}

function octaves() {
  Device.octaves(Array.prototype.slice.call(arguments));
}

function sync() {
  Device.sync();
}

function setstep() {
  Device.setStep(Array.prototype.slice.call(arguments));
}

function setlength(length) {
  Device.setLength(length);
}

function clear() {
  Device.clear();
}

function randomize() {
  Device.randomize(Array.prototype.slice.call(arguments));
}

function config() {
  Device.configure(Array.prototype.slice.call(arguments));
}

// После перезагрузки скрипта (autowatch) перечитать интерфейс.
if (typeof Task === 'function') {
  new Task(function () { Device.sync(); }).schedule(100);
}
