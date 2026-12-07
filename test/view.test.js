// Цвета и подсветка дорожки PITCH.
const test = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const { build, buildView } = require('../scripts/build');
const { openView, COLUMN, HEIGHT } = require('./view-harness');

const NORMAL = [0.278, 0.839, 1, 1];
const ACCENT = [1, 0.55, 0.1, 1];
const SLIDE = [0.3, 0.9, 0.4, 1];
const HELD = [0.66, 0.5, 1, 1];
const SOUNDING = [1, 0.92, 0.23, 1];
const CURSOR = [1, 1, 1, 0.2];

// основной скрипт + настоящая дорожка
function setup() {
  const view = openView(buildView());
  const max = vm.createContext({
    outlet: () => {},
    error: (msg) => assert.fail(msg),
    post: () => {},
    patcher: {
      getnamed: (name) => (name === 'pitch'
        ? { message: (selector, ...args) => view.send(selector, ...args) }
        : null),
    },
  });
  vm.runInContext(build(), max);
  const note = (step, ...pairs) => max.setstep(step, 'rest', 0, ...pairs);
  return { max, view, note };
}

const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
const columnRects = (view, step) => view.paint()
  .filter((r) => r.x >= (step - 1) * COLUMN && r.x < step * COLUMN && r.w < 544);
const has = (view, step, color) => columnRects(view, step).some((r) => same(r.color, color));
const soundingSteps = (view) => Array.from({ length: 16 }, (_, i) => i + 1)
  .filter((step) => has(view, step, SOUNDING));

test('colours: plain, accent, slide, tie', () => {
  const { view, note } = setup();
  note(1, 'note', 0);
  note(2, 'note', 2, 'accent', 1);
  note(3, 'note', 4, 'slide', 1);
  note(4, 'note', 5);
  note(5, 'tie', 1);
  assert.ok(has(view, 1, NORMAL));
  assert.ok(has(view, 2, ACCENT) && !has(view, 2, NORMAL));
  assert.ok(has(view, 3, SLIDE) && !has(view, 3, NORMAL));
  assert.ok(has(view, 4, NORMAL));
  assert.ok(has(view, 5, HELD));
});

test('accent with slide splits the bar in two colours', () => {
  const { view, note } = setup();
  note(1, 'note', 5, 'accent', 1, 'slide', 1);
  note(2, 'note', 7);
  assert.ok(has(view, 1, ACCENT) && has(view, 1, SLIDE));
});

test('a slide that leads into a rest is not coloured as a slide', () => {
  const { view, note } = setup();
  note(1, 'note', 5, 'slide', 1);
  assert.ok(has(view, 1, NORMAL) && !has(view, 1, SLIDE));
});

test('a tied step is drawn at the height of the held note', () => {
  const { view, note } = setup();
  note(1, 'note', 9);
  note(2, 'note', 1, 'tie', 1);
  assert.deepStrictEqual(view.step(1), [1, 9, 2 + 16, 0]);
});

test('cursor column and sounding note are separate', () => {
  const { view, note } = setup();
  note(1, 'note', 3);
  note(2, 'tie', 1);
  note(3, 'tie', 1);
  view.send('cursor', 3);
  assert.ok(has(view, 3, CURSOR));
  assert.ok(!has(view, 1, CURSOR));
  assert.deepStrictEqual(soundingSteps(view), [1, 2, 3]);
  view.send('cursor', 4); // пауза: курсор есть, звучащей ноты нет
  assert.ok(has(view, 4, CURSOR));
  assert.deepStrictEqual(soundingSteps(view), []);
  view.send('cursor', 0);
  assert.ok(!has(view, 4, CURSOR));
});

test('after a slide only the new note is marked as sounding', () => {
  const { view, note } = setup();
  note(1, 'note', 0, 'slide', 1);
  note(2, 'note', 7);
  view.send('cursor', 2);
  assert.deepStrictEqual(soundingSteps(view), [2]);
});

test('tie over the loop end belongs to the last note', () => {
  const { max, view, note } = setup();
  max.setlength(4);
  note(1, 'tie', 1);
  note(4, 'note', 6);
  view.send('cursor', 1);
  assert.deepStrictEqual(soundingSteps(view), [1, 4]);
});

test('painting across steps skips tied ones and leaves no gaps', () => {
  const sent = [];
  const view = openView(buildView(), (values) => sent.push(values));
  const data = [16];
  for (let i = 0; i < 16; i++) data.push(0, 0, i === 2 ? 16 + 2 : 8, -1);
  view.send('steps', ...data);
  view.press(0.5 * COLUMN, 1); // верх первого столбика
  view.move(4.5 * COLUMN, 1, 1); // быстро в пятый
  assert.deepStrictEqual(sent.at(-1).slice(0, 6), [13, 13, 1, 13, 13, 1]);
  view.move(4.5 * COLUMN, HEIGHT + 20, 0);
  assert.strictEqual(sent.at(-1)[4], 1);
});

test('view script stays within ES5 and has no import or require', () => {
  const code = buildView().replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /\b(let|const|class|import|require)\s|=>|`|\.\.\./);
});

test('the cursor is drawn over a full-height bar and under the sounding frame', () => {
  const { view, note } = setup();
  note(1, 'note', 12);
  view.send('cursor', 1);
  const order = columnRects(view, 1).map((r) => [NORMAL, CURSOR, SOUNDING].findIndex((c) => same(r.color, c)))
    .filter((k) => k >= 0);
  assert.deepStrictEqual([...new Set(order)], [0, 1, 2]);
});

test('a lane without data sends nothing on a click', () => {
  const sent = [];
  const view = openView(buildView(), (values) => sent.push(values));
  view.press(1, 1);
  view.move(300, 1, 0);
  assert.deepStrictEqual(sent, []);
});
