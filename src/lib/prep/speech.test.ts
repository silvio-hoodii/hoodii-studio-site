/* Regression suite for speech.ts.  node --experimental-strip-types src/lib/prep/speech.test.ts
 * The costly failures are lost words and doubled words; both directions are tested. */
import assert from 'node:assert/strict';
import { heard, type SpeechResult } from './speech.ts';

const R = (s: string, f: boolean, c?: number): SpeechResult => ({ isFinal: f, 0: { transcript: s, confidence: c } });

// Desktop: finals plus a trailing interim.
let h = heard([R('hello world', true), R('this is', false)], false);
assert.deepEqual(h.finals, ['hello world']);
assert.equal(h.mid, 'this is');

// Cumulative finals (some Android builds): the longer one replaces the shorter.
h = heard([R('again', true), R('again and more', true)], true);
assert.deepEqual(h.finals, ['again and more']);

// A resent identical final is dropped; a short new final is kept even if the last word matches.
h = heard([R('I said no', true), R('I said no', true), R('no', true)], false);
assert.deepEqual(h.finals, ['I said no', 'no']);

// Android: every final at confidence 0 is kept (never lose the whole answer).
h = heard([R('every final zero', true, 0)], true);
assert.deepEqual(h.finals, ['every final zero']);
assert.equal(h.skipped, 0);

// Android: a zero-confidence copy of a confident final is skipped, counted once per event.
h = heard([R('one two', true, 0.9), R('one two', true, 0), R('three', true, 0.8)], true);
assert.deepEqual(h.finals, ['one two', 'three']);
assert.equal(h.skipped, 1);

// Android: a zero-confidence final that is NOT a copy is real speech and kept.
h = heard([R('one two', true, 0.9), R('something new', true, 0)], true);
assert.deepEqual(h.finals, ['one two', 'something new']);

// Desktop never skips on confidence.
h = heard([R('one two', true, 0.9), R('one two', true, 0)], false);
assert.deepEqual(h.finals, ['one two']);
assert.equal(h.skipped, 0);

// Holes and empty transcripts are ignored.
h = heard([undefined, R('  ', true), R('ok', true)], false);
assert.deepEqual(h.finals, ['ok']);

console.log('speech tests: ok');
