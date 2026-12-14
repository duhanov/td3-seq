const test = require('node:test');
const assert = require('node:assert');
const { Rhythms, Pattern } = require('./load');

const base = { root: 0, scale: 'minorPentatonic', accentProb: 0, slideProb: 0, octaveProb: 0, tieProb: 0 };
const hitsOf = (p) => p.steps.slice(0, p.length).map((s, i) => (s.rest ? -1 : i)).filter((i) => i >= 0);

test('rhythm list: unique names, stored order, descriptions', () => {
  assert.deepStrictEqual(Pattern.RHYTHM_NAMES,
    ['random', 'offbeat', 'rolling', 'tresillo', 'charleston', 'downbeat', 'euclid']);
  assert.strictEqual(new Set(Rhythms.LIST.map((r) => r.name)).size, Rhythms.LIST.length);
  for (const r of Rhythms.LIST) {
    assert.ok(r.desc, r.id);
    for (const key of ['core', 'support']) {
      for (const i of r[key] || []) assert.ok(Number.isInteger(i) && i >= 0 && i < 16, `${r.id} ${key}`);
    }
  }
});

test('euclid weights: k hits spread evenly, E(4,16) and E(3,8), rotation', () => {
  const hits = (n, k, rotation) => Rhythms.weights('euclid', n, { hits: k, rotation })
    .map((w, i) => (w ? i : -1)).filter((i) => i >= 0);
  assert.deepStrictEqual(hits(16, 4, 0), [0, 4, 8, 12]);
  assert.deepStrictEqual(hits(8, 3, 0), [0, 3, 6]);
  assert.deepStrictEqual(hits(16, 4, 2), [2, 6, 10, 14]);
  assert.deepStrictEqual(hits(16, 0, 0), []);
  for (let k = 0; k <= 16; k++) for (let r = 0; r < 16; r++) assert.strictEqual(hits(16, k, r).length, k);
});

test('probabilities add up to the target and stay within 0..1', () => {
  const w = Rhythms.weights('offbeat', 16, { support: 0.35, ghost: 0.1 });
  for (const target of [0, 2, 4, 7.5, 11.2, 15, 16]) {
    const p = Rhythms.probabilities(w, target);
    assert.ok(p.every((x) => x >= 0 && x <= 1));
    assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - target) < 1e-6, `target ${target}`);
  }
});

test('offbeat: core steps always sound once density is moderate', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const p = Pattern.randomize(Pattern.create(), { ...base, rhythm: 'offbeat', density: 0.4, seed });
    for (const i of [2, 6, 10, 14]) assert.ok(!p.steps[i].rest, `seed ${seed} step ${i}`);
  }
});

test('euclid: Density sets the number of hits exactly', () => {
  for (const [density, count] of [[0.25, 4], [0.5, 8], [0.3125, 5], [1, 16], [0, 0]]) {
    const p = Pattern.randomize(Pattern.create(), { ...base, rhythm: 'euclid', density, seed: 3 });
    assert.strictEqual(hitsOf(p).length, count, `density ${density}`);
  }
  const p = Pattern.randomize(Pattern.create(), { ...base, rhythm: 'euclid', density: 0.25, seed: 3, rhythmRotation: 1 });
  assert.deepStrictEqual(hitsOf(p), [1, 5, 9, 13]);
});

test('templates keep the average density near the requested one', () => {
  for (const rhythm of Rhythms.IDS) {
    let sounding = 0;
    for (let seed = 1; seed <= 200; seed++) {
      sounding += hitsOf(Pattern.randomize(Pattern.create(), { ...base, rhythm, density: 0.6, seed })).length;
    }
    const mean = sounding / 200 / 16;
    assert.ok(Math.abs(mean - 0.6) < 0.06, `${rhythm}: ${mean}`);
  }
});

test('random rhythm is the old generator: same seed, same result', () => {
  const a = Pattern.randomize(Pattern.create(), { seed: 7, scale: 'blues' });
  const b = Pattern.randomize(Pattern.create(), { seed: 7, scale: 'blues', rhythm: 'random' });
  assert.deepStrictEqual(a, b);
});

test('templates are repeatable with a seed', () => {
  for (const rhythm of Rhythms.IDS) {
    const o = { ...base, rhythm, seed: 11, density: 0.5 };
    assert.deepStrictEqual(Pattern.randomize(Pattern.create(), o), Pattern.randomize(Pattern.create(), o));
  }
});

test('accents sit on the offbeat 8ths more often with a template', () => {
  const count = (extra) => {
    let off = 0;
    let down = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const p = Pattern.randomize(Pattern.create(),
        { ...base, rhythm: 'rolling', density: 1, accentProb: 0.3, seed, ...extra });
      for (let i = 0; i < 16; i++) {
        if (!p.steps[i].accent) continue;
        if (i % 4 === 2) off++; else if (i % 4 === 0) down++;
      }
    }
    return { off, down };
  };
  const boosted = count({});
  assert.ok(boosted.off > boosted.down * 1.2, JSON.stringify(boosted));
  const flat = count({ offbeatAccentBoost: 1 });
  assert.ok(Math.abs(flat.off - flat.down) < 0.2 * Math.max(flat.off, flat.down), JSON.stringify(flat));
});

test('mutate follows the rhythm too and keeps the other steps', () => {
  const start = Pattern.randomize(Pattern.create(), { ...base, rhythm: 'offbeat', density: 0.4, seed: 5 });
  for (let seed = 1; seed <= 40; seed++) {
    const m = Pattern.mutate(start, { ...base, rhythm: 'offbeat', density: 0.4, seed, amount: 0.25 });
    const changed = m.steps.filter((s, i) => JSON.stringify(s) !== JSON.stringify(start.steps[i]));
    assert.ok(changed.length <= 4, `seed ${seed}`);
    for (const i of [2, 6, 10, 14]) assert.ok(!m.steps[i].rest, `seed ${seed} step ${i}`);
  }
});

test('rhythm options are validated', () => {
  const bad = [
    { rhythm: 'waltz' }, { rhythm: 3 }, { rhythmRotation: -1 }, { rhythmRotation: 16 },
    { rhythmRotation: 1.5 }, { rhythmSupport: 2 }, { rhythmGhost: -0.1 }, { offbeatAccentBoost: -1 },
    { offbeatAccentBoost: NaN },
  ];
  for (const o of bad) {
    assert.throws(() => Pattern.randomize(Pattern.create(), o), `${JSON.stringify(o)}`);
    assert.throws(() => Pattern.mutate(Pattern.create(), o), `mutate ${JSON.stringify(o)}`);
  }
});

test('short patterns work with every rhythm', () => {
  for (const rhythm of Rhythms.IDS) {
    for (const length of [1, 3, 7, 16]) {
      const p = Pattern.randomize(Pattern.setLength(Pattern.create(), length), { ...base, rhythm, seed: 2 });
      assert.strictEqual(p.length, length);
    }
  }
});
