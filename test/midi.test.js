const test = require('node:test');
const assert = require('node:assert');
const { Pattern, Midi, patternOf } = require('./load');

// stepLength 120, gate 0.5 -> 60, slideOverlap 0.1 -> 12
const end = (e) => e.time + e.duration;

test('empty pattern gives no events', () => {
  assert.deepStrictEqual(Midi.toMidiEvents(Pattern.create()), []);
});

test('plain note: pitch, time, velocity, gate', () => {
  const events = Midi.toMidiEvents(patternOf({ note: 0 }, { note: 7 }));
  assert.deepStrictEqual(events, [
    { step: 0, time: 0, note: 36, velocity: 80, duration: 60 },
    { step: 1, time: 120, note: 43, velocity: 80, duration: 60 },
  ]);
});

test('octave flags and note 12', () => {
  const p = patternOf({ note: 0, octDown: true }, { note: 12 }, { note: 12, octUp: true });
  assert.deepStrictEqual(Midi.toMidiEvents(p).map((e) => e.note), [24, 48, 60]);
});

test('rest gives no note and keeps timing of the others', () => {
  const p = patternOf({ note: 1 }, { note: 2, rest: true }, { note: 3 });
  const events = Midi.toMidiEvents(p);
  assert.deepStrictEqual(events.map((e) => [e.step, e.time]), [[0, 0], [2, 240]]);
});

test('accent raises velocity; both velocities are configurable', () => {
  const p = patternOf({ note: 0, accent: true }, { note: 0 });
  assert.deepStrictEqual(Midi.toMidiEvents(p).map((e) => e.velocity), [120, 80]);
  const custom = Midi.toMidiEvents(p, { accentVelocity: 127, normalVelocity: 64 });
  assert.deepStrictEqual(custom.map((e) => e.velocity), [127, 64]);
});

test('slide: next note-on comes before this note-off', () => {
  const p = patternOf({ note: 0, slide: true }, { note: 5 }, { note: 7 });
  const [a, b, c] = Midi.toMidiEvents(p);
  assert.ok(b.time < end(a));
  assert.strictEqual(a.duration, 132);
  assert.strictEqual(b.duration, 60);
  assert.ok(end(b) < c.time);
});

test('slide chain overlaps every pair', () => {
  const p = patternOf({ note: 0, slide: true }, { note: 3, slide: true }, { note: 5 });
  const [a, b, c] = Midi.toMidiEvents(p);
  assert.ok(b.time < end(a));
  assert.ok(c.time < end(b));
});

test('slide into a rest is a normal gate', () => {
  const p = patternOf({ note: 0, slide: true }, { rest: true }, { note: 5 });
  assert.strictEqual(Midi.toMidiEvents(p)[0].duration, 60);
});

test('slide on the last step overlaps the first note of the next cycle', () => {
  const p = patternOf({ note: 0 }, { note: 3 }, { note: 5, slide: true });
  const last = Midi.toMidiEvents(p)[2];
  const patternEnd = 3 * 120;
  assert.strictEqual(end(last), patternEnd + 12);
});

test('slide on the last step without loop is a normal gate', () => {
  const p = patternOf({ note: 0 }, { note: 5, slide: true });
  assert.strictEqual(Midi.toMidiEvents(p, { loop: false })[1].duration, 60);
});

test('slide on the last step with a rest on step 0 is a normal gate', () => {
  const p = patternOf({ rest: true }, { note: 5, slide: true });
  assert.strictEqual(Midi.toMidiEvents(p)[0].duration, 60);
});

test('length below 16: steps beyond length are ignored', () => {
  let p = Pattern.create(3);
  for (let i = 0; i < 16; i++) p = Pattern.setStep(p, i, { note: i % 13, rest: false });
  assert.deepStrictEqual(Midi.toMidiEvents(p).map((e) => e.step), [0, 1, 2]);
});

test('length below 16: slide wraps at the pattern length, not at 16', () => {
  let p = patternOf({ note: 0 }, { note: 5, slide: true });
  p = Pattern.setStep(p, 2, { note: 9, rest: false });
  const last = Midi.toMidiEvents(p)[1];
  assert.strictEqual(end(last), 2 * 120 + 12);
});

test('same pitch slide merges into one note', () => {
  const p = patternOf({ note: 4, slide: true, accent: true }, { note: 4 }, { note: 7 });
  const events = Midi.toMidiEvents(p);
  assert.deepStrictEqual(events.map((e) => [e.step, e.velocity, e.duration]), [
    [0, 120, 180],
    [2, 80, 60],
  ]);
});

test('merged note can slide further', () => {
  const p = patternOf({ note: 4, slide: true }, { note: 4, slide: true }, { note: 7 });
  const [a, b] = Midi.toMidiEvents(p);
  assert.strictEqual(a.duration, 2 * 120 + 12);
  assert.ok(b.time < end(a));
});

test('same pitch slide with retrigger keeps two notes without overlap', () => {
  const p = patternOf({ note: 4, slide: true }, { note: 4 });
  const [a, b] = Midi.toMidiEvents(p, { samePitchSlide: 'retrigger' });
  assert.ok(end(a) < b.time);
});

test('same pitch across the loop boundary does not overlap', () => {
  const p = patternOf({ note: 4 }, { note: 7 }, { note: 4, slide: true });
  assert.strictEqual(Midi.toMidiEvents(p)[2].duration, 60);
  const one = patternOf({ note: 4, slide: true });
  assert.strictEqual(Midi.toMidiEvents(one)[0].duration, 60);
});

test('tie extends the previous note and adds no event', () => {
  const p = patternOf({ note: 2 }, { tie: true, accent: true }, { tie: true }, { note: 5 });
  const events = Midi.toMidiEvents(p);
  assert.deepStrictEqual(events.map((e) => [e.step, e.velocity, e.duration]), [
    [0, 80, 300],
    [3, 80, 60],
  ]);
});

test('tie after a rest is silent; rest wins over tie', () => {
  const p = patternOf({ note: 2 }, { rest: true, tie: true }, { tie: true });
  const events = Midi.toMidiEvents(p);
  assert.strictEqual(events.length, 1);
  assert.strictEqual(events[0].duration, 60);
});

test('tie on step 0 continues the last note when looping', () => {
  const p = patternOf({ tie: true }, { rest: true }, { note: 5 });
  assert.strictEqual(Midi.toMidiEvents(p)[0].duration, 180);
  assert.strictEqual(Midi.toMidiEvents(p, { loop: false })[0].duration, 60);
});

test('slide of a tied group follows tieSlideFrom', () => {
  const p = patternOf({ note: 0 }, { tie: true, slide: true }, { note: 5 });
  assert.strictEqual(Midi.toMidiEvents(p)[0].duration, 252);
  assert.strictEqual(Midi.toMidiEvents(p, { tieSlideFrom: 'last' })[0].duration, 252);
  assert.strictEqual(Midi.toMidiEvents(p, { tieSlideFrom: 'head' })[0].duration, 180);
});

test('gate, overlap, stepLength and baseNote are configurable', () => {
  const p = patternOf({ note: 0, slide: true }, { note: 1 });
  const [a, b] = Midi.toMidiEvents(p, {
    stepLength: 100, gate: 0.8, slideOverlap: 0.25, baseNote: 48,
  });
  assert.strictEqual(a.duration, 125);
  assert.strictEqual(b.duration, 80);
  assert.strictEqual(b.time, 100);
  assert.strictEqual(a.note, 48);
});

test('bad config is rejected', () => {
  const p = Pattern.create();
  for (const config of [
    { gate: 1 }, { gate: 0 }, { slideOverlap: 0 }, { slideOverlap: 0.6 },
    { accentVelocity: 128 }, { normalVelocity: 0 }, { baseNote: 120 },
    { stepLength: 0 }, { samePitchSlide: 'x' }, { tieSlideFrom: 'x' }, { gaet: 0.4 },
    { loop: 'false' }, { loop: '0' },
  ]) {
    assert.throws(() => Midi.toMidiEvents(p, config), Error, JSON.stringify(config));
  }
});
