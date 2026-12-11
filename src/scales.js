// Лады: единственный источник интервалов для генератора, маски и списка девайса.
// id - имя в коде, name - в списке, intervals - полутоны от тоники,
// mood и desc - для подсказки по кнопке "?".
//
// Тексты mood и desc - ЧЕРНОВИК: таблицу владельца ещё не прислали.
//
// Порядок менять нельзя: Live-сет хранит номер пункта. Новые лады - в конец, но
// это сдвинет номер Custom (он идёт после LIST): сеты с Custom надо учесть.

var Scales = (function () {
  var LIST = [
    { id: 'chromatic', name: 'Chromatic', intervals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      mood: 'полный хаос',
      desc: 'Все двенадцать полутонов: чистый рандом без тональности.' },
    { id: 'minor', name: 'Minor', intervals: [0, 2, 3, 5, 7, 8, 10],
      mood: 'тёмный, ровный',
      desc: 'Натуральный минор: надёжная мрачная основа для большинства линий.' },
    { id: 'phrygian', name: 'Phrygian', intervals: [0, 1, 3, 5, 7, 8, 10],
      mood: 'тревожный, восточный',
      desc: 'Низкая вторая ступень даёт напряжение, типичное для жёсткого эйсида и техно.' },
    { id: 'harmonicMinor', name: 'Harm Min', intervals: [0, 2, 3, 5, 7, 8, 11],
      mood: 'драматичный, напряжённый',
      desc: 'Минор с высокой седьмой ступенью: резкий, тянущий ход к тонике.' },
    { id: 'minorPentatonic', name: 'Min Pent', intervals: [0, 3, 5, 7, 10],
      mood: 'простой, безопасный',
      desc: 'Пять нот без полутонов: почти любой паттерн звучит складно.' },
    { id: 'blues', name: 'Blues', intervals: [0, 3, 5, 6, 7, 10],
      mood: 'грязный, тягучий',
      desc: 'Минорная пентатоника с добавленной пониженной квинтой, хороша со слайдами.' },
    { id: 'dorian', name: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10],
      mood: 'тёплый, грувовый',
      desc: 'Минор с высокой шестой ступенью: светлее обычного, хорош для хауса.' },
    { id: 'majorPent', name: 'Maj Pent', intervals: [0, 2, 4, 7, 9],
      mood: 'светлый, открытый',
      desc: 'Мажорная пентатоника: лёгкие и весёлые линии без напряжения.' },
    { id: 'mixolydian', name: 'Mixolydian', intervals: [0, 2, 4, 5, 7, 9, 10],
      mood: 'яркий, фанковый',
      desc: 'Мажор с низкой седьмой ступенью: бодрый звук без приторности.' },
    { id: 'locrian', name: 'Locrian', intervals: [0, 1, 3, 5, 6, 8, 10],
      mood: 'мрачный, неустойчивый',
      desc: 'Низкие вторая и пятая ступени: даже тоника не даёт чувства покоя.' },
    { id: 'phrygianDominant', name: 'Phryg Dom', intervals: [0, 1, 4, 5, 7, 8, 10],
      mood: 'испанский, горячий',
      desc: 'Низкая вторая и большая терция: яркий восточный колорит для гоа и псай.' },
    { id: 'hungarianMinor', name: 'Hung Min', intervals: [0, 2, 3, 6, 7, 8, 11],
      mood: 'цыганский, острый',
      desc: 'Минор с повышенными четвёртой и седьмой: два широких восточных скачка.' }
  ];

  var LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  var NATURAL = [0, 2, 4, 5, 7, 9, 11];
  // на какую букву от тоники приходится полутон, если в ладу не семь нот
  var DEGREE = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
  var SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  function byId(id) {
    for (var i = 0; i < LIST.length; i++) {
      if (LIST[i].id === id) return LIST[i];
    }
    return null;
  }

  // Запись нот от тоники с буквой letter. perIndex - по букве на каждую ноту
  // (так пишут семиступенные лады), иначе буква по ступени полутона.
  function spellFrom(letter, root, intervals, perIndex) {
    var signs = 0;
    var doubles = 0;
    var names = intervals.map(function (interval, i) {
      var at = (letter + (perIndex ? i : DEGREE[interval])) % 7;
      var shift = ((root + interval - NATURAL[at] + 18) % 12) - 6;
      signs += Math.abs(shift);
      if (Math.abs(shift) > 1) doubles++;
      var sign = shift > 0 ? '#' : 'b';
      var name = LETTERS[at];
      for (var k = 0; k < Math.abs(shift); k++) name += sign;
      return name;
    });
    return { names: names, signs: signs, doubles: doubles };
  }

  // Лучшая из записей C# и Db: меньше двойных знаков, потом меньше знаков,
  // при равенстве - диез, как в списке Root.
  function bestSpelling(root, intervals, perIndex) {
    var best = null;
    for (var letter = 0; letter < 7; letter++) {
      var offset = ((root - NATURAL[letter] + 18) % 12) - 6;
      if (Math.abs(offset) > 1) continue;
      if (offset !== 0 && NATURAL.indexOf(root) !== -1) continue; // C, а не B#
      var spelled = spellFrom(letter, root, intervals, perIndex);
      if (!best || spelled.doubles < best.doubles ||
          (spelled.doubles === best.doubles && (spelled.signs < best.signs ||
            (spelled.signs === best.signs && offset > 0)))) {
        best = spelled;
      }
    }
    return best;
  }

  // Ноты лада от тоники 0..11: для C Phrygian - C Db Eb F G Ab Bb.
  // Двойные диезы и бемоли не выводятся: сначала пробуется другая запись.
  function noteNames(root, intervals) {
    if (intervals.length !== 12) {
      if (intervals.length === 7) {
        var scale = bestSpelling(root, intervals, true);
        if (!scale.doubles) return scale.names;
      }
      var degrees = bestSpelling(root, intervals, false);
      if (!degrees.doubles) return degrees.names;
    }
    return intervals.map(function (i) { return SHARPS[(root + i) % 12]; });
  }

  return { LIST: LIST, byId: byId, noteNames: noteNames, ROOTS: SHARPS };
})();
