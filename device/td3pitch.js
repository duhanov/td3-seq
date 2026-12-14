// Копия ui/td3pitch.js, см. "npm run build". Не редактировать.
// Дорожка PITCH для объекта v8ui: 16 столбиков высоты с цветом по тому, что
// реально звучит. Своя отрисовка нужна потому, что live.step не умеет красить
// отдельные шаги. Паттерн здесь не хранится.
//
// Вход:  "steps <длина>" и по 4 числа на шаг: своя нота, нота на экране, флаги,
//        номер шага, чья нота сейчас звучит (с нуля, -1 - тишина).
//        "cursor <шаг 1..16>" - позиция секвенсора, "cursor 0" - убрать.
//        "kick <16 значений 0/1>" - на каких шагах такта бьёт кик (отметки сверху).
//        "scaleinfo <заголовок> <описание> <ноты>" - подсказка по ладу вместо
//        столбиков, "scaleinfo" без аргументов - убрать.
// Выход: после правки мышью 16 чисел "своя нота + 1";
//        щелчок по открытой подсказке - "closehelp".

mgraphics.init();
mgraphics.relative_coords = 0;
mgraphics.autofill = 0;

inlets = 1;
outlets = 1;
autowatch = 1;

var PitchView = (function () {
  var STEPS = 16;
  var LEVELS = 13; // C..C'
  var FLAG = { accent: 1, held: 2, slide: 4, silent: 8, locked: 16 };

  var COLORS = {
    background: [0.094, 0.114, 0.137, 1],
    beat: [1, 1, 1, 0.04],       // фон долей 1, 5, 9, 13
    cursor: [1, 1, 1, 0.2],      // где секвенсор
    sounding: [1, 0.92, 0.23, 1],// что звучит
    normal: [0.278, 0.839, 1, 1],
    accent: [1, 0.55, 0.1, 1],
    slide: [0.3, 0.9, 0.4, 1],
    held: [0.66, 0.5, 1, 1],
    silent: [1, 1, 1, 0.16],
    kick: [1, 0.3, 0.35, 1],     // отметка кика
    outside: 0.3                 // прозрачность шагов за длиной паттерна
  };

  var length = STEPS;
  var cursor = -1;
  var steps = [];
  for (var i = 0; i < STEPS; i++) {
    steps.push({ own: 0, shown: 0, flags: FLAG.silent, owner: -1 });
  }
  var kicks = [];  // на каких шагах бьёт кик
  for (var k = 0; k < STEPS; k++) kicks.push(false);
  var last = null; // предыдущая точка перетаскивания
  var ready = false; // пока не пришли данные, мышь ничего не отправляет
  var help = null;   // строки подсказки или null
  var swallow = false; // щелчок закрыл подсказку: до отпускания ничего не править
  var FONT_SIZE = 11;
  var LINE = 14;

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function rect(color, x, y, w, h, alpha) {
    mgraphics.set_source_rgba(color[0], color[1], color[2],
      alpha === undefined ? color[3] : color[3] * alpha);
    mgraphics.rectangle(x, y, w, h);
    mgraphics.fill();
  }

  // цвета столбика: удержание или акцент, плюс slide
  function palette(flags) {
    if (flags & FLAG.silent) return [COLORS.silent];
    var out = [];
    if (flags & FLAG.held) out.push(COLORS.held);
    else if (flags & FLAG.accent) out.push(COLORS.accent);
    if (flags & FLAG.slide) out.push(COLORS.slide);
    return out.length ? out : [COLORS.normal];
  }

  // перенос по словам под ширину дорожки
  function wrap(text, width) {
    var lines = [''];
    String(text).split(' ').forEach(function (word) {
      var current = lines[lines.length - 1];
      var next = current ? current + ' ' + word : word;
      if (current && mgraphics.text_measure(next)[0] > width) lines.push(word);
      else lines[lines.length - 1] = next;
    });
    return lines;
  }

  function paintHelp(width, height) {
    rect(COLORS.background, 0, 0, width, height);
    mgraphics.select_font_face('Arial');
    mgraphics.set_font_size(FONT_SIZE);
    var y = LINE - 2;
    help.forEach(function (text, k) {
      var color = k === 0 ? COLORS.sounding : [1, 1, 1, 0.9];
      wrap(text, width - 12).forEach(function (line) {
        mgraphics.set_source_rgba(color[0], color[1], color[2], color[3]);
        mgraphics.move_to(6, y);
        mgraphics.show_text(line);
        y += LINE;
      });
    });
  }

  function paint() {
    var width = mgraphics.size[0];
    var height = mgraphics.size[1];
    var column = width / STEPS;
    if (help) {
      paintHelp(width, height);
      return;
    }
    var sounding = cursor >= 0 && cursor < length ? steps[cursor].owner : -1;
    rect(COLORS.background, 0, 0, width, height);
    steps.forEach(function (step, i) {
      var x = i * column;
      var inside = i < length;
      var alpha = inside ? 1 : COLORS.outside;
      if (i % 4 === 0) rect(COLORS.beat, x, 0, column, height);
      var barHeight = (step.shown + 1) / LEVELS * height;
      var top = height - barHeight;
      var colors = palette(step.flags);
      colors.forEach(function (color, k) {
        rect(color, x + 2, top + k * barHeight / colors.length,
          column - 4, barHeight / colors.length, alpha);
      });
      // поверх столбика, иначе на высокой ноте курсора не видно
      if (kicks[i]) rect(COLORS.kick, x + 2, 0, column - 4, 4);
      if (i === cursor) rect(COLORS.cursor, x, 0, column, height);
      if (inside && sounding >= 0 && step.owner === sounding) {
        var h = Math.max(barHeight, 3);
        var y = height - h;
        rect(COLORS.sounding, x + 1, y, column - 2, 2);
        rect(COLORS.sounding, x + 1, height - 2, column - 2, 2);
        rect(COLORS.sounding, x + 1, y, 2, h);
        rect(COLORS.sounding, x + column - 3, y, 2, h);
      }
    });
  }

  function setData(values) {
    if (values.length < 1 + STEPS * 4) return;
    length = values[0];
    ready = true;
    for (var i = 0; i < STEPS; i++) {
      steps[i] = {
        own: values[1 + i * 4],
        shown: values[2 + i * 4],
        flags: values[3 + i * 4],
        owner: values[4 + i * 4]
      };
    }
    mgraphics.redraw();
  }

  function setKicks(values) {
    for (var i = 0; i < STEPS; i++) kicks[i] = values[i] > 0;
    mgraphics.redraw();
  }

  function setCursor(step) {
    var next = step >= 1 && step <= STEPS ? step - 1 : -1;
    if (next === cursor) return;
    cursor = next;
    mgraphics.redraw();
  }

  // Точка мыши -> номер столбика и значение 1..13
  function point(x, y) {
    var width = mgraphics.size[0];
    var height = mgraphics.size[1];
    return {
      step: clamp(Math.floor(x / (width / STEPS)), 0, STEPS - 1),
      value: clamp(Math.ceil((height - y) / height * LEVELS), 1, LEVELS)
    };
  }

  // Ведёт линию от предыдущей точки, чтобы быстрая мышь не пропускала шаги.
  // Шаг с tie своей высоты не имеет (locked), его не трогаем.
  function drag(from, to) {
    if (help) return; // под подсказкой столбики не редактируются
    if (!ready) return; // иначе один щелчок записал бы C во все 16 шагов
    var span = to.step - from.step;
    var count = Math.abs(span);
    var changed = false;
    for (var k = 0; k <= count; k++) {
      var t = count ? k / count : 1;
      var i = from.step + Math.round(span * t);
      var note = Math.round(from.value + (to.value - from.value) * t) - 1;
      var step = steps[i];
      if (step.flags & FLAG.locked || step.own === note) continue;
      step.own = note;
      step.shown = note;
      changed = true;
    }
    if (!changed) return;
    mgraphics.redraw();
    outlet(0, steps.map(function (s) { return s.own + 1; }));
  }

  return {
    paint: paint,
    setData: setData,
    setCursor: setCursor,
    setKicks: setKicks,
    setHelp: function (lines) {
      help = lines.length ? lines : null;
      mgraphics.redraw();
    },
    press: function (x, y) {
      swallow = help !== null;
      if (swallow) {
        last = null;
        outlet(0, 'closehelp');
        return;
      }
      last = point(x, y);
      drag(last, last);
    },
    move: function (x, y, button) {
      if (swallow) {
        if (!button) swallow = false;
        return;
      }
      var to = point(x, y);
      drag(last || to, to);
      last = button ? to : null;
    }
  };
})();

function paint() {
  PitchView.paint();
}

function steps() {
  PitchView.setData(Array.prototype.slice.call(arguments));
}

function scaleinfo() {
  PitchView.setHelp(Array.prototype.slice.call(arguments));
}

function kick() {
  PitchView.setKicks(Array.prototype.slice.call(arguments));
}

function cursor(step) {
  PitchView.setCursor(step);
}

function onclick(x, y) {
  PitchView.press(x, y);
}
onclick.local = 1;

function ondrag(x, y, button) {
  PitchView.move(x, y, button);
}
ondrag.local = 1;
