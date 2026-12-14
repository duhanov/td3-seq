const test = require('node:test');
const assert = require('node:assert');
const { Pattern } = require('./load');

const base = { root: 0, scale: 'minorPentatonic', accentProb: 0, slideProb: 0, octaveProb: 0, tieProb: 0 };
const KICK = [0, 4, 8, 12]; // 1, 5, 9, 13
const mask = (steps) => Array.from({ length: 16 }, (_, i) => steps.includes(i));
const sounding = (p) => p.steps.slice(0, p.length).map((s, i) => (s.rest ? -1 : i)).filter((i) => i >= 0);

test('kick modes are listed in the stored order', () => {
  assert.deepStrictEqual(Pattern.KICK_MODES, ['off', 'lock']);
});

test('lock puts notes on the kick steps once density allows', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const p = Pattern.randomize(Pattern.create(),
      { ...base, density: 0.4, kickMode: 'lock', kickMask: mask(KICK), seed });
    for (const i of KICK) assert.ok(!p.steps[i].rest, `seed ${seed} step ${i}`);
  }
});

test('lock favours the kick steps even at low density', () => {
  let onKick = 0;
  let off = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const p = Pattern.randomize(Pattern.create(),
      { ...base, density: 0.25, kickMode: 'lock', kickMask: mask(KICK), seed });
    for (const i of sounding(p)) { if (KICK.includes(i)) onKick++; else off++; }
  }
  assert.ok(onKick / 4 > 3 * (off / 12), `${onKick} on kick, ${off} elsewhere`);
});

test('kickOffWeight 0 plays the kick steps only', () => {
  for (const density of [0.1, 0.25, 0.5, 1]) {
    const p = Pattern.randomize(Pattern.create(),
      { ...base, density, kickMode: 'lock', kickMask: mask(KICK), kickOffWeight: 0, seed: 4 });
    sounding(p).forEach((i) => assert.ok(KICK.includes(i), `density ${density} step ${i}`));
  }
});

test('lock keeps the average density and works with every rhythm', () => {
  for (const rhythm of Pattern.RHYTHM_NAMES) {
    let total = 0;
    for (let seed = 1; seed <= 200; seed++) {
      total += sounding(Pattern.randomize(Pattern.create(),
        { ...base, rhythm, density: 0.5, kickMode: 'lock', kickMask: mask([0, 3, 8, 10, 11]), seed })).length;
    }
    assert.ok(Math.abs(total / 200 / 16 - 0.5) < 0.06, `${rhythm}: ${total / 200 / 16}`);
  }
});

test('off ignores the kick; lock without any kick changes nothing', () => {
  const o = { ...base, seed: 9, density: 0.5 };
  const plain = Pattern.randomize(Pattern.create(), o);
  assert.deepStrictEqual(Pattern.randomize(Pattern.create(), { ...o, kickMask: mask(KICK) }), plain);
  assert.deepStrictEqual(Pattern.randomize(Pattern.create(),
    { ...o, kickMode: 'lock', kickMask: mask([]) }), plain);
});

test('the 16-step kick repeats over a longer or shorter pattern', () => {
  const p = Pattern.randomize(Pattern.setLength(Pattern.create(), 8),
    { ...base, density: 0.5, kickMode: 'lock', kickMask: mask([0, 4]), kickOffWeight: 0, seed: 1 });
  assert.deepStrictEqual(sounding(p), [0, 4]);
});

test('mutate in lock mode keeps the notes on the kick', () => {
  const start = Pattern.randomize(Pattern.create(),
    { ...base, density: 0.4, kickMode: 'lock', kickMask: mask(KICK), seed: 2 });
  for (let seed = 1; seed <= 40; seed++) {
    const m = Pattern.mutate(start,
      { ...base, density: 0.4, kickMode: 'lock', kickMask: mask(KICK), seed, amount: 0.3 });
    for (const i of KICK) assert.ok(!m.steps[i].rest, `seed ${seed} step ${i}`);
  }
});

test('kick options are validated', () => {
  const bad = [
    { kickMode: 'dodge', kickMask: mask(KICK) }, { kickMode: 'lock' },
    { kickMask: [1, 0] }, { kickMask: Array(16).fill(2) }, { kickMask: 'x' },
    { kickMode: 'lock', kickMask: mask(KICK), kickOffWeight: -0.1 },
    { kickMode: 'lock', kickMask: mask(KICK), kickOffWeight: 2 },
  ];
  for (const o of bad) {
    assert.throws(() => Pattern.randomize(Pattern.create(), o), JSON.stringify(o));
    assert.throws(() => Pattern.mutate(Pattern.create(), o), `mutate ${JSON.stringify(o)}`);
  }
  assert.doesNotThrow(() => Pattern.randomize(Pattern.create(), { kickMask: Array(16).fill(1) }));
});

test('euclid + lock turns the pattern so that its hits land on the kick', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const p = Pattern.randomize(Pattern.create(),
      { ...base, rhythm: 'euclid', density: 0.25, kickMode: 'lock', kickMask: mask([2, 6, 10, 14]), seed });
    assert.deepStrictEqual(sounding(p), [2, 6, 10, 14]);
  }
  // кик, который рисунок не покрывает целиком: выбирается лучший сдвиг
  const p = Pattern.randomize(Pattern.create(),
    { ...base, rhythm: 'euclid', density: 0.25, kickMode: 'lock', kickMask: mask([1, 5, 9]), seed: 1 });
  assert.deepStrictEqual(sounding(p), [1, 5, 9, 13]);
  // без кика euclid прежний
  const plain = Pattern.randomize(Pattern.create(), { ...base, rhythm: 'euclid', density: 0.25, seed: 1 });
  assert.deepStrictEqual(sounding(plain), [0, 4, 8, 12]);
});

test('a kick outside the pattern length does not empty a short pattern', () => {
  const p = Pattern.randomize(Pattern.setLength(Pattern.create(), 8),
    { ...base, density: 0.7, kickMode: 'lock', kickMask: mask([8, 9, 10, 11]), kickOffWeight: 0, seed: 3 });
  assert.ok(sounding(p).length > 0);
});

test('lock does not switch on the offbeat accent boost of a template', () => {
  const run = (extra) => {
    let off = 0;
    let down = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const p = Pattern.randomize(Pattern.create(), { ...base, density: 1, accentProb: 0.3,
        kickMode: 'lock', kickMask: mask(KICK), seed, ...extra });
      for (let i = 0; i < 16; i++) {
        if (p.steps[i].accent) { if (i % 4 === 2) off++; else if (i % 4 === 0) down++; }
      }
    }
    return Math.abs(off - down) < 0.2 * Math.max(off, down);
  };
  assert.ok(run({}));
});
