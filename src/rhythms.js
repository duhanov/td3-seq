// Ритмические шаблоны для генератора. Шаблон не ставит ноты жёстко, а даёт
// каждому шагу вес: Density решает, сколько шагов зазвучит, а вес - какие.
// Порядок списка менять нельзя: в сете хранится номер пункта.
// Состав шагов (core/support) - черновик, подбирается на слух.
var Rhythms = (function () {
  // core - опорные шаги (вес 1), support - второстепенные (вес support),
  // остальные получают вес ghost. Шаги считаются с 0.
  var LIST = [
    { id: 'random', name: 'Random',
      desc: 'Без структуры: каждый шаг решается независимо.' },
    { id: 'offbeat', name: 'Offbeat',
      desc: 'Ноты на офф-долях 3, 7, 11, 15: басс между ударами кика.',
      core: [2, 6, 10, 14], support: [3, 7, 11, 15] },
    { id: 'rolling', name: 'Rolling',
      desc: 'Катящиеся шестнадцатые, сильные доли чуть важнее.',
      all: { downbeat: 1, eighth: 0.9, sixteenth: 0.75 } },
    { id: 'tresillo', name: 'Tresillo',
      desc: 'Синкопа 3+3+3+3+2+2: шаги 1, 4, 7, 10, 13, 15.',
      core: [0, 3, 6, 9, 12, 14], support: [8, 10, 15] },
    { id: 'charleston', name: 'Charleston',
      desc: 'Разреженно: первая доля и "и" второй, с воздухом.',
      core: [0, 6], support: [8, 14] },
    { id: 'downbeat', name: 'Downbeat',
      desc: 'Четыре удара на доли 1, 5, 9, 13: корни под кик.',
      core: [0, 4, 8, 12], support: [2, 6, 10, 14] },
    { id: 'euclid', name: 'Euclid',
      desc: 'Равномерно распределённые удары; их число задаёт Density.' }
  ];
  var IDS = LIST.map(function (r) { return r.id; });

  function byId(id) {
    for (var i = 0; i < LIST.length; i++) if (LIST[i].id === id) return LIST[i];
    throw new Error('rhythm must be one of ' + IDS.join(', ') + ', got ' + id);
  }

  function has(list, i) {
    return list.indexOf(i) !== -1;
  }

  // Веса шагов 0..length-1 или null для random (веса не нужны).
  // options: support, ghost (веса), rotation и hits (только для euclid).
  function weights(id, length, options) {
    var r = byId(id);
    if (id === 'random') return null;
    var out = [];
    var i;
    if (id === 'euclid') {
      var hits = Math.max(0, Math.min(length, options.hits));
      for (i = 0; i < length; i++) {
        // равномерное распределение: удар, когда i*k mod n < k, со сдвигом
        var at = ((i - options.rotation) % length + length) % length;
        out.push((at * hits) % length < hits ? 1 : 0);
      }
      return out;
    }
    for (i = 0; i < length; i++) {
      var s = i % 16;
      if (r.all) {
        out.push(s % 4 === 0 ? r.all.downbeat : (s % 4 === 2 ? r.all.eighth : r.all.sixteenth));
      } else if (has(r.core, s)) {
        out.push(1);
      } else if (has(r.support, s)) {
        out.push(options.support);
      } else {
        out.push(options.ghost);
      }
    }
    return out;
  }

  // Вероятности шагов так, чтобы в среднем звучало target шагов: p = min(1, c*w),
  // c подбирается делением пополам. Нулевой вес остаётся нулём.
  function probabilities(w, target) {
    var capacity = w.filter(function (x) { return x > 0; }).length;
    function sum(c) {
      return w.reduce(function (a, x) { return a + Math.min(1, c * x); }, 0);
    }
    if (target >= capacity) {
      return w.map(function (x) { return x > 0 ? 1 : 0; });
    }
    var lo = 0;
    var hi = 1;
    while (sum(hi) < target && hi < 1e9) hi *= 2;
    for (var k = 0; k < 60; k++) {
      var mid = (lo + hi) / 2;
      if (sum(mid) < target) lo = mid; else hi = mid;
    }
    return w.map(function (x) { return Math.min(1, hi * x); });
  }

  // Ноты, которые можно назначить киком (список Kick Note): -1 - любая, потом
  // MIDI 24..59. Имена как в Live: 60 = C3, значит 36 = C1.
  var KICK_NOTES = [-1];
  for (var n = 24; n <= 59; n++) KICK_NOTES.push(n);
  var NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  function noteName(note) {
    return note < 0 ? 'Any' : NAMES[note % 12] + (Math.floor(note / 12) - 2);
  }

  return { KICK_NOTES: KICK_NOTES, noteName: noteName, LIST: LIST, IDS: IDS, byId: byId, weights: weights, probabilities: probabilities };
})();
