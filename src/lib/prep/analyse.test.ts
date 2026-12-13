/* Regression suite for analyse.ts.  node --experimental-strip-types src/lib/prep/analyse.test.ts
 *
 * The refusals matter most: a keyword must not count inside a longer word ("plan" in "planning"),
 * and a trap phrase must be caught however it is capitalised or accented, because a missed trap is
 * a sentence he then says to an interviewer. */
import assert from 'node:assert/strict';
import { analyse, clock, norm } from './analyse.ts';

const kw = ['garden plan', 'thirty seconds', 'greenhouse', 'plan'];
const traps = ['fixed price', 'in production', 'guarantee'];

// Keywords on word boundaries, phrases across punctuation.
let a = analyse('The Garden Plan runs; then Greenhouse, in thirty seconds.', 60, kw, traps);
assert.deepEqual(a.hit, ['garden plan', 'thirty seconds', 'greenhouse', 'plan']);
assert.deepEqual(a.missed, []);
assert.equal(a.words, 9);
assert.equal(a.wpm, 9);

// "plan" must not match inside "planning".
a = analyse('We did planning together', 30, ['plan'], traps);
assert.deepEqual(a.hit, []);
assert.deepEqual(a.missed, ['plan']);

// Traps: case and accents do not hide them.
a = analyse('It was a FIXED PRICE deal and the tool ran In Production', 20, [], traps);
assert.deepEqual(a.traps, ['fixed price', 'in production']);
// A short trap inside a longer one counts once; on its own it still counts.
a = analyse('a fixed price', 5, [], ['fixed price', 'price']);
assert.deepEqual(a.traps, ['fixed price']);
a = analyse('the price went up', 5, [], ['fixed price', 'price']);
assert.deepEqual(a.traps, ['price']);
// Keywords take a plural or possessive ending, straight or curly apostrophe, and nothing longer.
a = analyse('Garden plans and Greenhouse’s rules, the gardens', 30, ['garden plan', 'greenhouse', 'garden'], []);
assert.deepEqual(a.hit, ['garden plan', 'greenhouse', 'garden']);
a = analyse('the planning and the planned', 30, ['plan'], []);
assert.deepEqual(a.missed, ['plan']);

// Traps catch other endings of the last word, but never the middle of a word.
a = analyse('both prices were fixed prices', 5, [], ['fixed price', 'price']);
assert.deepEqual(a.traps, ['fixed price']);
a = analyse('we guaranteed it', 5, [], ['guarantee']);
assert.deepEqual(a.traps, ['guarantee']);
a = analyse('an unpriced item', 5, [], ['price']);
assert.deepEqual(a.traps, []);
a = analyse('una garantía', 5, [], ['garantia']);
assert.deepEqual(a.traps, ['garantia']);

// Fillers counted, including two-word ones and repeats.
a = analyse('Um, so, like, you know, I mean um the plan', 12, [], []);
const f = Object.fromEntries(a.fillers.map((x) => [x.word, x.count]));
assert.equal(f.um, 2);
assert.equal(f.like, 1);
assert.equal(f['you know'], 1);
assert.equal(f['i mean'], 1);
assert.equal(a.fillerTotal, 5);

// No pace from a near-empty clip; empty text is zero words.
assert.equal(analyse('hello there', 4, [], []).wpm, null);
assert.equal(analyse('   ', 40, [], []).words, 0);

// Numbers and money survive normalising.
assert.ok(norm('From 3 days to 30 seconds, 5% and $20K').includes(' 30 seconds '));
assert.ok(norm('$20K').includes('$20k'));

// Repeated content words: three or more, stop words and short words ignored.
a = analyse('billing billing billing that that that that the the the the process process', 30, [], []);
assert.deepEqual(a.repeated, [{ word: 'billing', count: 3 }]);
// Filler rate only from 20 words up.
assert.equal(analyse('um one two three', 10, [], []).fillerRate, null);
a = analyse('um ' + 'word '.repeat(19), 30, [], []);
assert.equal(a.words, 20);
assert.equal(a.fillerRate, 5);

assert.equal(clock(92), '1:32');
assert.equal(clock(5), '0:05');

console.log('analyse tests: ok');
