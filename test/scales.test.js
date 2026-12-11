const test = require('node:test');
const assert = require('node:assert');
const { Scales, Pattern } = require('./load');

test('every scale: intervals sorted, unique and within 0..11', () => {
  for (const { id, intervals } of Scales.LIST) {
    assert.ok(intervals.length > 0, id);
    assert.ok(intervals.every((i) => Number.isInteger(i) && i >= 0 && i <= 11), `${id}: range`);
    assert.deepStrictEqual(intervals, [...new Set(intervals)].sort((a, b) => a - b), `${id}: sorted, unique`);
    assert.strictEqual(intervals[0], 0, `${id}: tonic`);
  }
});

test('every scale has a name, a 2-3 word mood and a one sentence description', () => {
  for (const { id, name, mood, desc } of Scales.LIST) {
    assert.ok(name && name.length <= 10, `${id}: short name`);
    const words = mood.split(/\s+/).length;
    assert.ok(words >= 2 && words <= 3, `${id}: mood "${mood}"`);
    assert.ok(/^[^.!?]+\.$/.test(desc), `${id}: one sentence`);
  }
  assert.strictEqual(new Set(Scales.LIST.map((s) => s.name)).size, Scales.LIST.length);
});

test('the generator takes its intervals from Scales, in the stored order', () => {
  assert.deepStrictEqual(Pattern.SCALE_NAMES, [...Scales.LIST.map((s) => s.id), 'custom']);
  for (const { id, intervals } of Scales.LIST) assert.deepStrictEqual(Pattern.SCALES[id], intervals);
});

const spell = (root, id) => Scales.noteNames(root, Scales.byId(id).intervals).join(' ');

test('notes are spelled from the root', () => {
  assert.strictEqual(spell(0, 'phrygian'), 'C Db Eb F G Ab Bb');
  assert.strictEqual(spell(0, 'minor'), 'C D Eb F G Ab Bb');
  assert.strictEqual(spell(9, 'minorPentatonic'), 'A C D E G');
  assert.strictEqual(spell(0, 'hungarianMinor'), 'C D Eb F# G Ab B');
  assert.strictEqual(spell(4, 'phrygianDominant'), 'E F G# A B C D');
  assert.strictEqual(spell(1, 'minor'), 'C# D# E F# G# A B');
  assert.strictEqual(spell(10, 'mixolydian'), 'Bb C D Eb F G Ab');
  assert.strictEqual(spell(8, 'harmonicMinor'), 'Ab Bb Cb Db Eb Fb G'); // без F##
  assert.strictEqual(spell(3, 'phrygianDominant'), 'Eb Fb G Ab Bb Cb Db');
});

test('spelled notes always sound as the intervals say', () => {
  const natural = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const pitch = (name) => (natural[name[0]] + (name.match(/#/g) || []).length
    - (name.match(/b/g) || []).length + 24) % 12;
  for (let bits = 1; bits < 4096; bits++) {
    const intervals = Array.from({ length: 12 }, (_, i) => i).filter((i) => (bits >> i) & 1);
    for (let root = 0; root < 12; root++) {
      assert.deepStrictEqual(Scales.noteNames(root, intervals).map(pitch),
        intervals.map((i) => (root + i) % 12), `${root}: ${intervals}`);
    }
  }
});

test('no double sharps or flats for any set of notes', () => {
  assert.strictEqual(Scales.noteNames(0, [0, 2, 3, 5, 6, 7, 10]).join(' '), 'C D Eb F Gb G Bb');
  for (let bits = 1; bits < 4096; bits++) {
    const intervals = Array.from({ length: 12 }, (_, i) => i).filter((i) => (bits >> i) & 1);
    for (let root = 0; root < 12; root++) {
      const text = Scales.noteNames(root, intervals).join(' ');
      assert.doesNotMatch(text, /bb|##/, `${root}: ${intervals} -> ${text}`);
    }
  }
});
