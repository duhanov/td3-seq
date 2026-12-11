const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { Pattern, Midi, patternOf, sequence } = require('./load');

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

// Параметры по умолчанию с нулевыми вероятностями, чтобы проверять по одной.
const quiet = { density: 1, accentProb: 0, slideProb: 0, octaveProb: 0, tieProb: 0 };
const sounding = (p) => p.steps.slice(0, p.length).filter((s) => !s.rest);
const inScale = (note, root, scale) =>
  Pattern.SCALES[scale].includes(((note - root) % 12 + 12) % 12);

test('randomize: probabilities 0 and 1', () => {
  const none = Pattern.randomize(Pattern.create(), quiet);
  assert.ok(none.steps.every((s) => !s.accent && !s.slide && !s.rest && !s.tie && !s.octUp && !s.octDown));
  const accents = Pattern.randomize(Pattern.create(), { ...quiet, accentProb: 1, octaveProb: 1 });
  assert.ok(accents.steps.every((s) => s.accent && (s.octUp !== s.octDown)));
  const silent = Pattern.randomize(Pattern.create(), { ...quiet, density: 0 });
  assert.ok(silent.steps.every((s) => s.rest));
  const tied = Pattern.randomize(Pattern.create(4), { ...quiet, tieProb: 1, accentProb: 1 });
  assert.deepStrictEqual(tied.steps.slice(0, 4).map((s) => s.tie), [false, true, true, true]);
  assert.ok(tied.steps.slice(1, 4).every((s) => !s.accent && s.note === tied.steps[0].note));
});

test('randomize: every note belongs to the scale, in every key', () => {
  for (const scale of Object.keys(Pattern.SCALES)) {
    for (let root = 0; root < 12; root++) {
      for (let seed = 0; seed < 20; seed++) {
        const p = Pattern.randomize(Pattern.create(), { scale, root, seed, octaveProb: 0.5 });
        for (const s of p.steps) {
          assert.ok(inScale(s.note, root, scale), `${scale} root ${root} note ${s.note}`);
          assert.ok(s.note >= 0 && s.note <= 12 && !(s.octUp && s.octDown));
        }
      }
    }
  }
});

test('randomize: all notes of the scale appear, including the upper C', () => {
  const seen = new Set();
  for (let seed = 0; seed < 200; seed++) {
    sounding(Pattern.randomize(Pattern.create(), { scale: 'minor', root: 0, seed }))
      .forEach((s) => seen.add(s.note));
  }
  assert.deepStrictEqual([...seen].sort((a, b) => a - b), [0, 2, 3, 5, 7, 8, 10, 12]);
});

function shares(options) {
  const count = {};
  let total = 0;
  for (let seed = 0; seed < 2000; seed++) {
    for (const s of Pattern.randomize(Pattern.create(), { ...quiet, ...options, seed }).steps) {
      const degree = ((s.note - options.root) % 12 + 12) % 12;
      count[degree] = (count[degree] || 0) + 1;
      total++;
    }
  }
  return (degree) => (count[degree] || 0) / total;
}

test('randomize: tonic most often, then fifth, then minor third', () => {
  for (const root of [0, 9]) {
    const share = shares({ scale: 'minor', root });
    assert.ok(share(0) > 0.3 && share(0) < 0.4, `tonic ${share(0)}`);
    assert.ok(share(0) > share(7) && share(7) > share(3), 'tonic > fifth > third');
    for (const other of [2, 5, 8, 10]) assert.ok(share(3) > share(other));
  }
});

test('randomize: weights are settings; chromatic ignores them', () => {
  const heavy = shares({ scale: 'minor', root: 0, otherWeight: 20 });
  assert.ok(heavy(2) > heavy(0));
  const flat = shares({ scale: 'chromatic', root: 0, rootWeight: 100 });
  for (let degree = 0; degree < 12; degree++) {
    assert.ok(Math.abs(flat(degree) - 1 / 12) < 0.01, `degree ${degree}: ${flat(degree)}`);
  }
});

test('randomize: density, accent and octave shares match the parameters', () => {
  for (const density of [0.25, 0.6, 0.8]) {
    let on = 0, accents = 0, octaves = 0;
    for (let seed = 0; seed < 1000; seed++) {
      const p = Pattern.randomize(Pattern.create(), { ...quiet, density, accentProb: 0.3, octaveProb: 0.2, seed });
      for (const s of p.steps) {
        on += s.rest ? 0 : 1;
        accents += s.accent ? 1 : 0;
        octaves += s.octUp || s.octDown ? 1 : 0;
      }
    }
    assert.ok(Math.abs(on / 16000 - density) < 0.02, `density ${density}: ${on / 16000}`);
    assert.ok(Math.abs(accents / 16000 - 0.3) < 0.02);
    assert.ok(Math.abs(octaves / 16000 - 0.2) < 0.02);
  }
});

// Независимая проверка по звучащей высоте: слайд внутри связки нота+tie
// относится к её первому шагу, а ведёт в то, что идёт после связки.
function chains(p) {
  const steps = p.steps.slice(0, p.length);
  const held = (s) => s.tie && !s.rest;
  const out = [];
  steps.forEach((head, i) => {
    if (head.rest || head.tie) return;
    const members = [i];
    let at = (i + 1) % p.length;
    while (held(steps[at]) && members.length < p.length) {
      members.push(at);
      at = (at + 1) % p.length;
    }
    out.push({ head, members, next: steps[at], slide: members.some((m) => steps[m].slide) });
  });
  return out;
}

function assertNoSamePitchSlide(p, label) {
  for (const c of chains(p)) {
    if (!c.slide || c.next.rest || c.next.tie) continue;
    assert.notStrictEqual(Pattern.stepPitch(c.head), Pattern.stepPitch(c.next), `${label}: same pitch`);
  }
}

function assertAudibleSlides(p, label) {
  assertNoSamePitchSlide(p, label);
  for (const c of chains(p)) {
    if (c.slide) assert.ok(!c.next.rest && !c.next.tie, `${label}: nothing to slide into`);
  }
}

test('randomize: slide never leads into the same pitch or a rest, also over the loop end', () => {
  let slides = 0;
  for (let seed = 0; seed < 3000; seed++) {
    const p = Pattern.randomize(Pattern.create(1 + (seed % 16)), {
      scale: 'minorPentatonic', slideProb: 1, tieProb: 0.3, density: 0.9, seed,
    });
    assertAudibleSlides(p, `seed ${seed}`);
    slides += p.steps.filter((s) => s.slide).length;
  }
  assert.ok(slides > 3000, `slides are still produced: ${slides}`);
});

test('randomize: same seed gives the same pattern, other seed another', () => {
  const p = Pattern.create();
  const before = snapshot(p);
  const make = (seed) => snapshot(Pattern.randomize(p, { scale: 'blues', root: 4, seed }));
  assert.strictEqual(make(7), make(7));
  assert.notStrictEqual(make(7), make(8));
  assert.strictEqual(make(-3), make(-3));
  assert.strictEqual(new Set(Array.from({ length: 100 }, (_, i) => make(i))).size, 100);
  assert.strictEqual(snapshot(p), before);
});

test('randomize: only steps within the length change', () => {
  const p = Pattern.create(5);
  assert.deepStrictEqual(Pattern.randomize(p, { seed: 1 }).steps.slice(5), p.steps.slice(5));
});

test('randomize rejects bad options', () => {
  const p = Pattern.create();
  for (const bad of [
    { density: 2 }, { accentProb: -1 }, { acentProb: 0.5 }, { root: 12 }, { root: 1.5 },
    { scale: 'major' }, { scale: 'toString' }, { scale: 'custom' },
    { scale: 'custom', mask: [1, 1] }, { scale: 'custom', mask: Array(12).fill(2) }, { rootWeight: 0 }, { seed: 1.5 }, { amount: 0.2 },
  ]) {
    assert.throws(() => Pattern.randomize(p, bad), Error, JSON.stringify(bad));
  }
});

const changedSteps = (a, b) => a.steps
  .map((s, i) => (snapshot(s) === snapshot(b.steps[i]) ? -1 : i))
  .filter((i) => i >= 0);

test('mutate changes only about a fifth of the steps and stays in the scale', () => {
  const key = { scale: 'phrygian', root: 5 };
  for (let seed = 0; seed < 1000; seed++) {
    const p = Pattern.randomize(Pattern.create(), { ...key, slideProb: 0.5, seed });
    const before = snapshot(p);
    const q = Pattern.mutate(p, { ...key, slideProb: 0.5, seed: seed + 5000 });
    assert.strictEqual(snapshot(p), before);
    // 3 шага из 16, плюс не больше трёх соседей, у которых снят слайд
    const changed = changedSteps(p, q);
    const notOnlySlide = changed.filter((i) =>
      snapshot({ ...p.steps[i], slide: false }) !== snapshot({ ...q.steps[i], slide: false }));
    assert.ok(notOnlySlide.length <= 3, `seed ${seed}: ${notOnlySlide}`);
    assert.ok(changed.length <= 6);
    q.steps.forEach((s) => assert.ok(inScale(s.note, key.root, key.scale)));
    assertAudibleSlides(q, `seed ${seed}`);
  }
});

test('mutate: amount, length and seed', () => {
  const p = Pattern.randomize(Pattern.create(8), { seed: 1 });
  assert.deepStrictEqual(Pattern.mutate(p, { amount: 0, seed: 2 }), p);
  const all = Pattern.mutate(p, { amount: 1, seed: 2 });
  assert.deepStrictEqual(all.steps.slice(8), p.steps.slice(8));
  assert.ok(changedSteps(p, all).length > 4);
  assert.deepStrictEqual(Pattern.mutate(p, { seed: 3 }), Pattern.mutate(p, { seed: 3 }));
  const one = Pattern.mutate(Pattern.create(1), { density: 1, tieProb: 0, seed: 4 });
  assert.strictEqual(one.steps[0].rest, false);
  assert.throws(() => Pattern.mutate(p, { amount: 2 }));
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

// '0s 0t 7 3': нота, slide, tie
const chainOf = (spec) => spec.split(' ').reduce((p, token, i) => Pattern.setStep(p, i, {
  rest: token === '-',
  note: token === '-' ? 0 : parseInt(token, 10),
  tie: token.includes('t'),
  slide: token.includes('s'),
}), Pattern.create(spec.split(' ').length));
const only = { scale: 'minorPentatonic', density: 1, octaveProb: 0 };

test('repeated MUTATE never leaves a slide that swallows the next note', () => {
  for (let run = 0; run < 300; run++) {
    const options = { scale: 'minorPentatonic', tieProb: 0.4, slideProb: 0.7, density: 0.9 };
    let p = Pattern.randomize(Pattern.create(1 + (run % 16)), { ...options, seed: run });
    for (let k = 0; k < 40; k++) {
      p = Pattern.mutate(p, { ...options, amount: 0.25, seed: run * 100 + k });
      assertAudibleSlides(p, `run ${run} mutate ${k}`);
      const count = (samePitchSlide) => Midi.toMidiEvents(p, { samePitchSlide }).length;
      assert.strictEqual(count('merge'), count('retrigger'), `run ${run} mutate ${k}: note swallowed`);
    }
  }
});

test('MUTATE on hand-made tie chains never leads a slide into the same pitch', () => {
  for (const spec of ['0 0ts 7 3', '0s 0t 7 3']) {
    for (let seed = 0; seed < 400; seed++) {
      const q = Pattern.mutate(chainOf(spec), { ...only, amount: 0.25, slideProb: 0, tieProb: seed % 2, seed });
      assertNoSamePitchSlide(q, `${spec} seed ${seed}`);
    }
  }
});

// Генератор, при котором mutate (amount 0.25 из 4 шагов) выбирает шаг index.
const choose = (index, rest = 0.5) => {
  let first = true;
  return () => {
    if (!first) return rest;
    first = false;
    return (index + 0.5) / 4;
  };
};

test('MUTATE keeps the audible slide of steps it did not choose', () => {
  const options = { ...only, amount: 0.25, slideProb: 0 };
  // перегенерирован только tie: слайд первого шага связки остаётся
  const head = Pattern.mutate(chainOf('0s 0t 7 3'), { ...options, tieProb: 1, random: choose(1) });
  assert.deepStrictEqual([head.steps[0].slide, head.steps[1].tie], [true, true]);
  // перегенерирован посторонний шаг: слайд на tie остаётся
  const tied = Pattern.mutate(chainOf('0 0ts 7 3'), { ...options, tieProb: 0, random: choose(3) });
  assert.strictEqual(tied.steps[1].slide, true);
});

test('MUTATE drops a chain slide once the note after the chain gets the same pitch', () => {
  // random 0 выбирает тонику C: после связки теперь тоже C
  const options = { ...only, amount: 0.25, slideProb: 0, tieProb: 0, random: choose(2, 0) };
  for (const spec of ['0 0ts 7 3', '0s 0t 7 3']) {
    const q = Pattern.mutate(chainOf(spec), { ...options, random: choose(2, 0) });
    assert.strictEqual(Pattern.stepPitch(q.steps[2]) % 12, 0);
    assertNoSamePitchSlide(q, spec);
  }
});

test('MUTATE does not cut a tie that wraps over the pattern end', () => {
  const p = chainOf('0t 3 5 7');
  for (let seed = 0; seed < 200; seed++) {
    const q = Pattern.mutate(p, { amount: 0.25, density: 0, seed });
    if (q.steps[0].tie) assert.strictEqual(q.steps[3].rest, false, `seed ${seed}`);
  }
});

test('MUTATE never ties the only note to itself and silences the pattern', () => {
  const events = (p) => Midi.toMidiEvents(p).length;
  const short = chainOf('0t 3 7');
  const drone = Array.from({ length: 16 }, (_, i) => i)
    .reduce((p, i) => Pattern.setStep(p, i, { rest: 0, note: 3, tie: i === 1 ? 0 : 1 }), Pattern.create());
  assert.ok(events(Pattern.mutate(short, { amount: 0.67, seed: 800 })) > 0);
  for (let seed = 0; seed < 20000; seed++) {
    assert.ok(events(Pattern.mutate(drone, { amount: 0.01, seed })) > 0, `drone seed ${seed}`);
  }
});

const maskOf = (...intervals) => Array.from({ length: 12 }, (_, i) => intervals.includes(i));
const inMask = (note, root, mask) => mask[((note - root) % 12 + 12) % 12];

test('the scale list and the added scales', () => {
  assert.deepStrictEqual(Pattern.SCALES.majorPent, [0, 2, 4, 7, 9]);
  assert.deepStrictEqual(Pattern.SCALES.mixolydian, [0, 2, 4, 5, 7, 9, 10]);
  assert.deepStrictEqual(Pattern.SCALES.locrian, [0, 1, 3, 5, 6, 8, 10]);
  assert.deepStrictEqual(Pattern.SCALES.phrygianDominant, [0, 1, 4, 5, 7, 8, 10]);
  assert.deepStrictEqual(Pattern.SCALES.hungarianMinor, [0, 2, 3, 6, 7, 8, 11]);
  assert.deepStrictEqual(Pattern.SCALE_NAMES, [...Object.keys(Pattern.SCALES), 'custom']);
  // номера прежних пунктов не должны сдвигаться: сет хранит номер
  assert.strictEqual(Pattern.SCALE_NAMES.indexOf('dorian'), 6);
  assert.deepStrictEqual(Pattern.scaleMask('majorPent'), maskOf(0, 2, 4, 7, 9));
});

test('custom mask: randomize and mutate stay inside any mask, in any key', () => {
  for (let run = 0; run < 1500; run++) {
    const bits = 1 + ((run * 2654435761) % 4095); // разные непустые маски
    const mask = Array.from({ length: 12 }, (_, i) => Boolean((bits >> i) & 1));
    const options = { scale: 'custom', mask, root: run % 12, octaveProb: 0.4, tieProb: 0.3, slideProb: 0.5 };
    let p = Pattern.randomize(Pattern.create(), { ...options, seed: run });
    for (let k = 0; k < 3; k++) {
      for (const s of p.steps) {
        assert.ok(inMask(s.note, options.root, mask), `run ${run}: note ${s.note}`);
      }
      p = Pattern.mutate(p, { ...options, amount: 0.5, seed: run + k });
    }
  }
});

test('custom mask with one note, also without the tonic', () => {
  const p = Pattern.randomize(Pattern.create(), { scale: 'custom', mask: maskOf(6), root: 2, seed: 1 });
  assert.ok(p.steps.every((s) => s.note === 8));
});

test('empty mask does not fail: only the tonic remains', () => {
  for (let root = 0; root < 12; root++) {
    const options = { scale: 'custom', mask: maskOf(), root, density: 1, slideProb: 1, seed: root };
    const p = Pattern.randomize(Pattern.create(), options);
    assert.ok(p.steps.every((s) => ((s.note - root) % 12 + 12) % 12 === 0), `root ${root}`);
    assert.ok(p.steps.some((s) => !s.rest));
    const q = Pattern.mutate(p, { ...options, amount: 1 });
    assert.ok(q.steps.every((s) => ((s.note - root) % 12 + 12) % 12 === 0));
  }
});

test('custom mask uses the degree weights, tonic most often', () => {
  const share = shares({ scale: 'custom', mask: maskOf(0, 1, 4, 7, 11), root: 0 });
  for (const other of [1, 4, 7, 11]) assert.ok(share(0) > share(other));
  const heavy = shares({ scale: 'custom', mask: maskOf(0, 4), root: 0, otherWeight: 40 });
  assert.ok(heavy(4) > heavy(0), 'weights stay configurable');
});

test('a preset ignores the mask argument', () => {
  const options = { scale: 'majorPent', seed: 5 };
  assert.deepStrictEqual(
    Pattern.randomize(Pattern.create(), { ...options, mask: maskOf(1) }),
    Pattern.randomize(Pattern.create(), options));
});
