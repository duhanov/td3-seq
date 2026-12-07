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
