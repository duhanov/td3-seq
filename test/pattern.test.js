const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Pattern, patternOf, sequence } = require('./load');

const notes = (p) => p.steps.slice(0, p.length).map((s) => s.note);
const pitches = (p) => p.steps.slice(0, p.length).map(Pattern.stepPitch);
const snapshot = (p) => JSON.stringify(p);

test('create: 16 rest steps, length 1..16', () => {
  const p = Pattern.create();
  assert.strictEqual(p.length, 16);
  assert.strictEqual(p.steps.length, 16);
  assert.ok(p.steps.every((s) => s.rest));
  assert.strictEqual(Pattern.create(1).length, 1);
  for (const bad of [0, 17, 1.5, '4']) assert.throws(() => Pattern.create(bad));
});

test('setStep returns a new pattern and accepts 0/1 flags', () => {
  const p = Pattern.create();
  const before = snapshot(p);
  const q = Pattern.setStep(p, 3, { note: 12, accent: 1, rest: 0 });
  assert.strictEqual(snapshot(p), before);
  assert.deepStrictEqual(
    [q.steps[3].note, q.steps[3].accent, q.steps[3].rest],
    [12, true, false]
  );
});

test('setStep validates input', () => {
  const p = Pattern.create();
  assert.throws(() => Pattern.setStep(p, 16, { note: 0 }));
  assert.throws(() => Pattern.setStep(p, 0, { note: 13 }));
  assert.throws(() => Pattern.setStep(p, 0, { accent: 2 }));
  assert.throws(() => Pattern.setStep(p, 0, { acent: true }));
  assert.throws(() => Pattern.setStep(p, 0, { octUp: 1, octDown: 1 }));
});

test('octUp and octDown replace each other', () => {
  let p = Pattern.setStep(Pattern.create(), 0, { octUp: true });
  p = Pattern.setStep(p, 0, { octDown: true });
  assert.deepStrictEqual([p.steps[0].octUp, p.steps[0].octDown], [false, true]);
  p = Pattern.setStep(p, 0, { octUp: true });
  assert.deepStrictEqual([p.steps[0].octUp, p.steps[0].octDown], [true, false]);
});

test('setLength keeps step data; clear keeps length', () => {
  let p = Pattern.setStep(Pattern.create(), 10, { note: 5, rest: false });
  p = Pattern.setLength(Pattern.setLength(p, 4), 16);
  assert.strictEqual(p.steps[10].note, 5);
  const c = Pattern.clear(Pattern.setLength(p, 4));
  assert.strictEqual(c.length, 4);
  assert.deepStrictEqual(c.steps, Pattern.create().steps);
});

test('transpose crosses octaves and does not mutate', () => {
  const p = patternOf({ note: 11 }, { note: 1 });
  const before = snapshot(p);
  assert.deepStrictEqual(pitches(Pattern.transpose(p, 3)), [14, 4]);
  const down = Pattern.transpose(p, -3);
  assert.deepStrictEqual(pitches(down), [8, -2]);
  assert.deepStrictEqual([down.steps[1].note, down.steps[1].octDown], [10, true]);
  assert.strictEqual(snapshot(p), before);
});

test('transpose keeps the octave flag while the note fits', () => {
  const p = patternOf({ note: 0, octUp: true });
  const back = Pattern.transpose(Pattern.transpose(p, 1), -1);
  assert.deepStrictEqual(back, p);
});

test('transpose out of range: fold by default, clamp on request', () => {
  const p = patternOf({ note: 11, octUp: true }, { note: 1, octDown: true });
  assert.deepStrictEqual(pitches(Pattern.transpose(p, 3)), [14, -8]);
  assert.deepStrictEqual(pitches(Pattern.transpose(p, 3, { outOfRange: 'clamp' })), [24, -8]);
  assert.deepStrictEqual(pitches(Pattern.transpose(p, -3)), [20, -2]);
});

test('rotate right and left within length only', () => {
  let p = patternOf({ note: 1 }, { note: 2 }, { note: 3 });
  p = Pattern.setStep(p, 3, { note: 9 });
  const before = snapshot(p);
  const right = Pattern.rotate(p, 1);
  assert.deepStrictEqual(notes(right), [3, 1, 2]);
  assert.strictEqual(right.steps[3].note, 9);
  assert.deepStrictEqual(notes(Pattern.rotate(p, -1)), [2, 3, 1]);
  assert.deepStrictEqual(Pattern.rotate(p, 3), p);
  assert.deepStrictEqual(Pattern.rotate(p, -7), Pattern.rotate(p, 2));
  assert.strictEqual(snapshot(p), before);
});

test('rotate moves all step flags together', () => {
  const p = patternOf({ note: 1, accent: true, slide: true, octUp: true }, { note: 2 });
  assert.deepStrictEqual(Pattern.rotate(p, 1).steps[1], p.steps[0]);
});

test('nudge shifts exactly count distinct sounding steps', () => {
  const p = patternOf({ note: 0 }, { rest: true }, { note: 0 }, { tie: true }, { note: 0 });
  const before = snapshot(p);
  const q = Pattern.nudge(p, 2, 1, { random: sequence(0) });
  assert.deepStrictEqual(notes(q), [1, 0, 1, 0, 0]);
  assert.strictEqual(snapshot(p), before);
});

test('nudge crosses the octave boundary', () => {
  const p = patternOf({ note: 12 });
  const q = Pattern.nudge(p, 1, 2);
  assert.deepStrictEqual([q.steps[0].note, q.steps[0].octUp], [2, true]);
});

test('nudge: count larger than available, zero, and includeSilent', () => {
  const p = patternOf({ note: 0 }, { rest: true });
  assert.deepStrictEqual(notes(Pattern.nudge(p, 16, 1)), [1, 0]);
  assert.deepStrictEqual(Pattern.nudge(p, 0, 1), p);
  assert.deepStrictEqual(notes(Pattern.nudge(p, 2, 1, { includeSilent: true })), [1, 1]);
});

test('nudge stays within length and repeats with the same generator', () => {
  let p = patternOf({ note: 0 }, { note: 0 });
  p = Pattern.setStep(p, 2, { note: 0, rest: false });
  const a = Pattern.nudge(p, 16, 1, { random: sequence(0.99, 0.5) });
  const b = Pattern.nudge(p, 16, 1, { random: sequence(0.99, 0.5) });
  assert.deepStrictEqual(a, b);
  assert.strictEqual(a.steps[2].note, 0);
});

test('randomize respects densities', () => {
  const none = Pattern.randomize(Pattern.create(), {
    accentDensity: 0, slideDensity: 0, restDensity: 0, tieDensity: 0,
  });
  assert.ok(none.steps.every((s) => !s.accent && !s.slide && !s.rest && !s.tie));
  const all = Pattern.randomize(Pattern.create(), {
    accentDensity: 1, slideDensity: 1, restDensity: 0, tieDensity: 0,
  });
  assert.ok(all.steps.every((s) => s.accent && s.slide));
});

test('randomize: valid steps, within length, input untouched', () => {
  const p = Pattern.create(5);
  const before = snapshot(p);
  for (let run = 0; run < 200; run++) {
    const q = Pattern.randomize(p);
    q.steps.slice(0, 5).forEach((s, i) => {
      assert.ok(Number.isInteger(s.note) && s.note >= 0 && s.note <= 12);
      assert.ok(!(s.octUp && s.octDown));
      assert.ok(!s.tie || (i > 0 && !s.rest && !q.steps[i - 1].rest));
    });
    assert.deepStrictEqual(q.steps.slice(5), p.steps.slice(5));
  }
  assert.strictEqual(snapshot(p), before);
});

test('randomize really sets notes, rests, ties and octaves', () => {
  const base = { restDensity: 0, tieDensity: 0, octUpDensity: 0, octDownDensity: 0 };
  const run = (options) => Pattern.randomize(Pattern.create(4), { ...base, ...options }).steps.slice(0, 4);
  assert.ok(run({ random: sequence(0) }).every((s) => s.note === 0));
  assert.ok(run({ random: sequence(0.999) }).every((s) => s.note === 12));
  assert.ok(run({ restDensity: 1 }).every((s) => s.rest));
  assert.deepStrictEqual(run({ tieDensity: 1 }).map((s) => s.tie), [false, true, true, true]);
  assert.ok(run({ octUpDensity: 1 }).every((s) => s.octUp && !s.octDown));
  assert.ok(run({ octDownDensity: 1 }).every((s) => s.octDown && !s.octUp));
});

test('transpose clamps at the lower edge', () => {
  const p = patternOf({ note: 1, octDown: true });
  assert.deepStrictEqual(pitches(Pattern.transpose(p, -3, { outOfRange: 'clamp' })), [-12]);
});

test('transpose and nudge reject misspelled options', () => {
  const p = patternOf({ note: 0 });
  assert.throws(() => Pattern.transpose(p, 1, { outofRange: 'clamp' }));
  assert.throws(() => Pattern.nudge(p, 1, 1, { includeSilnet: true }));
});

test('randomize rejects bad options', () => {
  const p = Pattern.create();
  assert.throws(() => Pattern.randomize(p, { accentDensity: 2 }));
  assert.throws(() => Pattern.randomize(p, { acentDensity: 0.5 }));
  assert.throws(() => Pattern.randomize(p, { octUpDensity: 0.6, octDownDensity: 0.6 }));
});

test('src/ has no import or require', () => {
  const dir = path.join(__dirname, '..', 'src');
  for (const file of fs.readdirSync(dir)) {
    const code = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\bimport\b|\brequire\b/, file);
  }
});

test('note entered into a rest does not inherit a hidden octave', () => {
  const p = Pattern.transpose(Pattern.create(), -1); // у пауз теперь скрытый octDown
  assert.strictEqual(p.steps[0].octDown, true);
  const entered = Pattern.setStep(p, 0, { note: 5, rest: 0 });
  assert.strictEqual(Pattern.stepPitch(entered.steps[0]), 5);
  const stillRest = Pattern.setStep(p, 0, { note: 5 });
  assert.strictEqual(Pattern.stepPitch(stillRest.steps[0]), 5);
});

test('explicit octave is respected when entering a note into a rest', () => {
  const p = Pattern.transpose(Pattern.create(), -1);
  const down = Pattern.setStep(p, 0, { note: 5, octDown: 1, rest: 0 });
  assert.strictEqual(Pattern.stepPitch(down.steps[0]), -7);
  const up = Pattern.setStep(p, 0, { note: 5, octUp: 1, rest: 0 });
  assert.strictEqual(Pattern.stepPitch(up.steps[0]), 17);
  const noUp = Pattern.setStep(p, 0, { note: 5, octUp: 0, rest: 0 });
  assert.strictEqual(Pattern.stepPitch(noUp.steps[0]), 5);
});

test('un-resting keeps the transposed pitch; a sounding step keeps its octave', () => {
  const p = Pattern.transpose(Pattern.create(), -1);
  const back = Pattern.setStep(p, 0, { rest: 0 });
  assert.strictEqual(Pattern.stepPitch(back.steps[0]), -1);
  const changed = Pattern.setStep(back, 0, { note: 5 });
  assert.strictEqual(Pattern.stepPitch(changed.steps[0]), -7);
});

test('transpose shift normalization matches octave-by-octave folding', () => {
  const p = patternOf({ note: 0, octDown: true }, { note: 5 }, { note: 12, octUp: true });
  for (let d = -200; d <= 200; d++) {
    const folded = pitches(p).map((start) => {
      let v = start + d;
      while (v > 24) v -= 12;
      while (v < -12) v += 12;
      return v;
    });
    assert.deepStrictEqual(pitches(Pattern.transpose(p, d)), folded, `fold ${d}`);
    const clamped = pitches(p).map((start) => Math.max(-12, Math.min(24, start + d)));
    assert.deepStrictEqual(pitches(Pattern.transpose(p, d, { outOfRange: 'clamp' })), clamped, `clamp ${d}`);
  }
});

test('huge shifts return at once and stay valid', { timeout: 2000 }, () => {
  const p = patternOf({ note: 1 }, { note: 2 }, { note: 3 });
  for (const n of [1e18, -1e18, 1e300, -1e300]) {
    for (const q of [Pattern.transpose(p, n), Pattern.nudge(p, 3, n), Pattern.rotate(p, n)]) {
      assert.ok(q.steps.every((s) => s.note >= 0 && s.note <= 12));
    }
    assert.deepStrictEqual(notes(Pattern.rotate(p, n)).sort(), [1, 2, 3]);
  }
});

// Объект js в Max понимает только ES5.
test('src/ stays within ES5 syntax', () => {
  const dir = path.join(__dirname, '..', 'src');
  for (const file of fs.readdirSync(dir)) {
    const code = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /\b(let|const|class)\s|=>|`|\.\.\./, file);
  }
});
