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
