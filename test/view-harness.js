// Запускает скрипт v8ui с подменённым mgraphics, который запоминает всё
// нарисованное. Настоящая отрисовка Max здесь не проверяется.
const vm = require('node:vm');

const WIDTH = 544;
const HEIGHT = 58;
const COLUMN = WIDTH / 16;

function openView(source, onOutput) {
  let rects = [];
  let color;
  let pending;
  let data = [];
  let texts = [];
  const context = {
    mgraphics: {
      size: [WIDTH, HEIGHT],
      init() {},
      redraw() {},
      select_font_face() {},
      set_font_size() {},
      move_to(x, y) { pending = { x, y }; },
      show_text(text) { texts.push({ ...pending, text }); },
      text_measure: (text) => [String(text).length * 6, 11],
      set_source_rgba(...c) { color = c; },
      rectangle(x, y, w, h) { pending = { x, y, w, h }; },
      fill() { rects.push({ ...pending, color }); },
    },
    outlet: (n, ...args) => onOutput && onOutput(JSON.parse(JSON.stringify(args.flat()))),
  };
  const view = vm.createContext(context);
  vm.runInContext(source, view);

  return {
    send(selector, ...args) {
      if (selector === 'steps') data = args;
      view[selector](...args);
    },
    // своя нота каждого шага после последнего "steps"
    notes: () => Array.from({ length: 16 }, (_, i) => data[1 + i * 4]),
    // шаг с нуля: [своя нота, нота на экране, флаги, чья нота звучит]
    step: (i) => data.slice(1 + i * 4, 5 + i * 4),
    // щелчок по столбику step (1..16) на высоте значения 1..13
    click(step, value) {
      view.onclick((step - 0.5) * COLUMN, HEIGHT - (value - 0.5) * (HEIGHT / 13), 1);
      view.ondrag((step - 0.5) * COLUMN, HEIGHT - (value - 0.5) * (HEIGHT / 13), 0);
    },
    at(step, y) {
      view.onclick((step - 0.5) * COLUMN, y, 1);
      view.ondrag((step - 0.5) * COLUMN, y, 0);
    },
    press: (x, y) => view.onclick(x, y, 1),
    move: (x, y, button) => view.ondrag(x, y, button),
    text() {
      rects = [];
      texts = [];
      view.paint();
      return texts;
    },
    paint() {
      rects = [];
      view.paint();
      return rects;
    },
  };
}

module.exports = { openView, WIDTH, HEIGHT, COLUMN };
