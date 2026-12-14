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

  // Лады берутся из Scales (scales.js идёт раньше при сборке).
  // custom берёт ноты из options.mask.
  var SCALES = {};
  Scales.LIST.forEach(function (scale) { SCALES[scale.id] = scale.intervals; });
  var SCALE_NAMES = Scales.LIST.map(function (scale) { return scale.id; })
    .concat('custom');

  var RANDOM_DEFAULTS = {
    root: 0,              // тоника, 0 = C .. 11 = B
    scale: 'chromatic',   // chromatic - полный рандом, веса ступеней не действуют
                          // 'custom' - ноты из options.mask
    density: 0.7,         // доля звучащих шагов
    accentProb: 0.25,
    slideProb: 0.2,       // среди шагов, где слайд будет слышен
    octaveProb: 0.2,      // октава вверх или вниз, поровну
    tieProb: 0.1,
    rootWeight: 4,        // веса ступеней: тоника, квинта, малая терция, прочие
    fifthWeight: 2.5,
    minorThirdWeight: 2,
    otherWeight: 0.8,
    rhythm: 'random',     // шаблон ритма, см. Rhythms.IDS; random - без структуры
    rhythmRotation: 0,    // сдвиг рисунка euclid, 0..length-1
    rhythmSupport: 0.35,  // вес второстепенных шагов шаблона
    rhythmGhost: 0.1,     // вес остальных шагов шаблона
    offbeatAccentBoost: 1.5, // во сколько раз чаще акцент на "и" (только при rhythm не random)
    kickMode: 'off',      // off - кик не учитывается, lock - ноты на шагах кика
    kickOffWeight: 0.15   // вес шага без кика в режиме lock (шаги кика имеют вес 1)
  };
  var KICK_MODES = ['off', 'lock']; // порядок = пунктам списка Input, менять нельзя
  var MUTATE_AMOUNT = 0.2; // какую долю шагов меняет mutate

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

  // Генератор Парка-Миллера: одинаковый seed даёт одинаковый паттерн.
  // Только обычная арифметика, чтобы работать и в старом объекте js.
  function seededRandom(seed) {
    var m = 2147483647;
    var state = ((seed % (m - 1)) + (m - 1)) % (m - 1) + 1;
    function next() {
      state = (state * 48271) % m;
      return (state - 1) / (m - 1);
    }
    for (var i = 0; i < 10; i++) next(); // первые числа у близких seed похожи
    return next;
  }

  // Маска лада: 12 значений, полутон от тоники разрешён или нет.
  function scaleMask(name) {
    if (!SCALES.hasOwnProperty(name)) throw new Error('unknown scale: ' + name);
    var mask = [];
    for (var i = 0; i < 12; i++) mask.push(SCALES[name].indexOf(i) !== -1);
    return mask;
  }

  // Разрешённые полутоны от тоники. Пустая маска - остаётся одна тоника.
  function maskIntervals(mask) {
    if (!mask || mask.length !== 12) {
      throw new Error('mask must have 12 values, got ' + mask);
    }
    var out = [];
    for (var i = 0; i < 12; i++) {
      if (toFlag('mask', mask[i])) out.push(i);
    }
    return out.length ? out : [0];
  }

  function generatorSettings(options, extra) {
    checkKeys('randomize', options,
      Object.keys(RANDOM_DEFAULTS).concat('seed', 'random', 'mask', 'kickMask', extra || []));
    var s = {};
    Object.keys(RANDOM_DEFAULTS).forEach(function (key) {
      s[key] = options[key] !== undefined ? options[key] : RANDOM_DEFAULTS[key];
    });
    checkInteger('root', s.root, 0, 11);
    if (s.scale === 'custom') {
      s.intervals = maskIntervals(options.mask);
    } else if (SCALES.hasOwnProperty(s.scale)) {
      s.intervals = SCALES[s.scale]; // mask при готовом ладе не используется
    } else {
      throw new Error('scale must be one of ' + SCALE_NAMES.join(', ') + ', got ' + s.scale);
    }
    ['density', 'accentProb', 'slideProb', 'octaveProb', 'tieProb'].forEach(function (key) {
      if (typeof s[key] !== 'number' || !(s[key] >= 0 && s[key] <= 1)) {
        throw new Error(key + ' must be 0..1, got ' + s[key]);
      }
    });
    ['rootWeight', 'fifthWeight', 'minorThirdWeight', 'otherWeight'].forEach(function (key) {
      if (typeof s[key] !== 'number' || !(s[key] > 0) || !isFinite(s[key])) {
        throw new Error(key + ' must be a number above 0, got ' + s[key]);
      }
    });
    Rhythms.byId(s.rhythm); // бросает на неизвестный шаблон
    checkInteger('rhythmRotation', s.rhythmRotation, 0, MAX_STEPS - 1);
    ['rhythmSupport', 'rhythmGhost'].forEach(function (key) {
      if (typeof s[key] !== 'number' || !(s[key] >= 0 && s[key] <= 1)) {
        throw new Error(key + ' must be 0..1, got ' + s[key]);
      }
    });
    if (typeof s.offbeatAccentBoost !== 'number' || !(s.offbeatAccentBoost >= 0)
      || !isFinite(s.offbeatAccentBoost)) {
      throw new Error('offbeatAccentBoost must be a number from 0, got ' + s.offbeatAccentBoost);
    }
    if (KICK_MODES.indexOf(s.kickMode) === -1) {
      throw new Error('kickMode must be one of ' + KICK_MODES.join(', ') + ', got ' + s.kickMode);
    }
    if (typeof s.kickOffWeight !== 'number' || !(s.kickOffWeight >= 0 && s.kickOffWeight <= 1)) {
      throw new Error('kickOffWeight must be 0..1, got ' + s.kickOffWeight);
    }
    s.kickMask = null;
    if (options.kickMask !== undefined) {
      if (!options.kickMask || options.kickMask.length !== MAX_STEPS) {
        throw new Error('kickMask must have ' + MAX_STEPS + ' values, got ' + options.kickMask);
      }
      s.kickMask = [];
      for (var k = 0; k < MAX_STEPS; k++) s.kickMask.push(toFlag('kickMask', options.kickMask[k]));
    } else if (s.kickMode !== 'off') {
      throw new Error('kickMode ' + s.kickMode + ' needs kickMask');
    }
    if (options.seed !== undefined) checkAnyInteger('seed', options.seed);
    s.random = options.seed !== undefined ? seededRandom(options.seed)
      : (options.random || Math.random);
    return s;
  }

  // Нота 0..12 из лада. Сначала по весам выбирается ступень, потом, если это C,
  // нижняя или верхняя, чтобы две клавиши C не удваивали её вес.
  function pickNote(s) {
    var intervals = s.intervals;
    var weights = intervals.map(function (interval) {
      if (s.scale === 'chromatic') return 1;
      if (interval === 0) return s.rootWeight;
      if (interval === 7) return s.fifthWeight;
      if (interval === 3) return s.minorThirdWeight;
      return s.otherWeight;
    });
    var total = weights.reduce(function (a, b) { return a + b; }, 0);
    var r = s.random() * total;
    var k = 0;
    while (k < intervals.length - 1 && r >= weights[k]) {
      r -= weights[k];
      k++;
    }
    var note = (s.root + intervals[k]) % 12;
    var high = s.random() < 0.5;
    return note === 0 && high ? MAX_NOTE : note;
  }

  // Вероятность звучания каждого шага для паттерна длиной length: null, если
  // шаблон random (тогда везде просто density).
  function soundingChances(s, length) {
    var options = {
      support: s.rhythmSupport, ghost: s.rhythmGhost,
      rotation: s.rhythmRotation, hits: Math.round(s.density * length)
    };
    // lock: шаги, где бьёт кик (маска по 16 шагам такта), важнее остальных;
    // пока в пределах длины паттерна кика нет, режим ничего не меняет
    var locked = false;
    var j;
    for (j = 0; j < length && s.kickMode === 'lock'; j++) {
      if (s.kickMask[j % MAX_STEPS]) locked = true;
    }
    // у euclid удары заданы рисунком, поэтому lock подбирает его сдвиг так, чтобы
    // как можно больше ударов пришлось на кик (при равенстве - ближе к rhythmRotation)
    var euclidLock = locked && s.rhythm === 'euclid';
    if (euclidLock) {
      var best = -1;
      for (var r = 0; r < length; r++) {
        var shifted = Rhythms.weights('euclid', length,
          { support: 0, ghost: 0, rotation: r, hits: options.hits });
        var score = 0;
        for (j = 0; j < length; j++) if (shifted[j] && s.kickMask[j % MAX_STEPS]) score++;
        if (score > best) { best = score; options.rotation = r; }
      }
    }
    var w = Rhythms.weights(s.rhythm, length, options);
    if (locked && !euclidLock) {
      var base = w;
      w = [];
      for (j = 0; j < length; j++) {
        w.push((base ? base[j] : 1) * (s.kickMask[j % MAX_STEPS] ? 1 : s.kickOffWeight));
      }
    }
    if (!w) return null;
    // euclid задаёт число ударов сам, поэтому цель - ровно столько шагов
    return Rhythms.probabilities(w, s.rhythm === 'euclid'
      ? Math.round(s.density * length) : s.density * length);
  }

  // Один новый шаг. previous - шаг перед ним или null; tie копирует его высоту.
  // Число вызовов random постоянно, поэтому seed воспроизводим.
  function randomStep(s, previous, index, chances) {
    var step = emptyStep();
    step.note = pickNote(s);
    var octave = s.random();
    step.octUp = octave < s.octaveProb / 2;
    step.octDown = !step.octUp && octave < s.octaveProb;
    var accentProb = s.accentProb;
    if (chances && s.rhythm !== 'random' && index % 4 === 2) accentProb = Math.min(1, accentProb * s.offbeatAccentBoost);
    step.accent = s.random() < accentProb;
    step.rest = !(s.random() < (chances ? chances[index] : s.density));
    var tie = s.random() < s.tieProb;
    if (tie && !step.rest && previous && !previous.rest) {
      step.tie = true;
      step.accent = false; // на tie акцент не звучит
      step.note = previous.note;
      step.octUp = previous.octUp;
      step.octDown = previous.octDown;
    }
    return step;
  }

  // Связка - шаг с нотой и идущие за ним tie, по кругу. Звучит она на высоте
  // первого шага, а своя нота у tie-шагов не слышна.
  function isHeld(step) {
    return step.tie && !step.rest;
  }

  function startsNote(step) {
    return !step.tie && !step.rest;
  }

  // Первый шаг связки, в которой стоит шаг i, или null, если там тишина.
  function headOf(pattern, i) {
    var length = pattern.length;
    for (var k = 0; k < length; k++) {
      var step = pattern.steps[(i - k + length) % length];
      if (!isHeld(step)) return step.rest ? null : step;
    }
    return null;
  }

  // Что идёт после связки, в которой стоит шаг i.
  function afterChain(pattern, i) {
    var length = pattern.length;
    var at = (i + 1) % length;
    for (var k = 0; k < length && isHeld(pattern.steps[at]); k++) at = (at + 1) % length;
    return pattern.steps[at];
  }

  // Слышен ли слайд, стоящий на шаге i (где бы в связке он ни был).
  function slideAudible(pattern, i) {
    var head = headOf(pattern, i);
    var next = afterChain(pattern, i);
    return head !== null && startsNote(next) && stepPitch(head) !== stepPitch(next);
  }

  // Ведёт ли связка шага i в ту же высоту: такой слайд склеил бы две ноты.
  function slidesIntoSamePitch(pattern, i) {
    var head = headOf(pattern, i);
    var next = afterChain(pattern, i);
    return head !== null && startsNote(next) && stepPitch(head) === stepPitch(next);
  }

  // Куда генератор ставит слайд: только на последний шаг связки и только слышимый.
  function canSlide(pattern, i) {
    return !isHeld(pattern.steps[(i + 1) % pattern.length]) && slideAudible(pattern, i);
  }

  // Заполняет шаги в пределах длины. Параметры - см. RANDOM_DEFAULTS, плюс
  // seed (повторяемый результат) или random (свой генератор).
  function randomize(pattern, options) {
    var s = generatorSettings(options || {});
    var out = copy(pattern);
    var i;
    var chances = soundingChances(s, out.length);
    for (i = 0; i < out.length; i++) {
      out.steps[i] = randomStep(s, i > 0 ? out.steps[i - 1] : null, i, chances);
    }
    // слайды вторым проходом: нужно знать соседнюю ноту
    for (i = 0; i < out.length; i++) {
      var wanted = s.random() < s.slideProb;
      out.steps[i].slide = wanted && canSlide(out, i);
    }
    return out;
  }

  // Меняет только часть шагов (options.amount, по умолчанию 0.2), в том же ладу.
  // Остальные шаги не трогаются; исключение - слайд, который из-за изменения
  // перестал быть слышен или повёл в ту же высоту, снимается.
  function mutate(pattern, options) {
    options = options || {};
    var amount = options.amount !== undefined ? options.amount : MUTATE_AMOUNT;
    if (typeof amount !== 'number' || !(amount >= 0 && amount <= 1)) {
      throw new Error('amount must be 0..1, got ' + amount);
    }
    var s = generatorSettings(options, ['amount']);
    var out = copy(pattern);
    var length = out.length;
    var chances = soundingChances(s, length);
    var count = amount > 0 ? Math.max(1, Math.round(amount * length)) : 0;
    var free = [];
    var i;
    for (i = 0; i < length; i++) free.push(i);
    var chosen = [];
    for (i = 0; i < count; i++) {
      chosen.push(free.splice(Math.floor(s.random() * free.length), 1)[0]);
    }
    chosen.sort(function (a, b) { return a - b; });
    chosen.forEach(function (at) {
      // новый tie повторяет ту высоту, которая реально звучит перед ним
      var previous = at > 0 ? headOf(out, at - 1) : null;
      // по кругу можно дойти до самого заменяемого шага: он не источник для tie
      if (previous === out.steps[at]) previous = null;
      var step = randomStep(s, previous, at, chances);
      // не обрывать связку, идущую дальше, в том числе через конец паттерна
      if (length > 1 && isHeld(out.steps[(at + 1) % length])) step.rest = false;
      out.steps[at] = step;
    });
    chosen.forEach(function (at) {
      out.steps[at].slide = s.random() < s.slideProb && canSlide(out, at);
    });
    for (i = 0; i < length; i++) {
      if (chosen.indexOf(i) !== -1 || !out.steps[i].slide || slideAudible(out, i)) continue;
      // слайды, неслышные и до изменения, оставляем как есть
      if (slideAudible(pattern, i) || slidesIntoSamePitch(out, i)) out.steps[i].slide = false;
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
    randomize: randomize,
    mutate: mutate,
    SCALES: SCALES,
    SCALE_NAMES: SCALE_NAMES,
    scaleMask: scaleMask,
    RHYTHM_NAMES: Rhythms.IDS,
    KICK_MODES: KICK_MODES,
    RANDOM_DEFAULTS: RANDOM_DEFAULTS
  };
})();
