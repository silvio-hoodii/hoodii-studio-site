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

// Speech spellings: a long product name split in two, numbers as words, US -ize.
a = analyse('the green house team took four hours to standardize it', 30, ['greenhouse', '4 hours', 'standardise'], []);
assert.deepEqual(a.hit, ['greenhouse', '4 hours', 'standardise']);
a = analyse('in 30 seconds', 30, ['thirty seconds'], []);
assert.deepEqual(a.hit, ['thirty seconds']);
// ...but a split word never joins across into something else, and short words never join.
a = analyse('a green field and a house', 30, ['greenhouse'], []);
assert.deepEqual(a.missed, ['greenhouse']);
a = analyse('the prize size', 30, ['prise'], []);
assert.deepEqual(a.missed, ['prise']);
// Trap "$" = whole word; "A unless B" = only when B is not said.
a = analyse('a ragged edge', 5, [], ['rag$']);
assert.deepEqual(a.traps, []);
a = analyse('we used RAG for it', 5, [], ['rag$']);
assert.deepEqual(a.traps, ['rag']);
a = analyse('a team of 150', 5, [], ['team of 15$']);
assert.deepEqual(a.traps, []);
a = analyse('the old figure, said alone', 5, [], ['old figure unless new figure']);
assert.deepEqual(a.traps, ['old figure']);
a = analyse('the old figure; to be exact the new figure', 5, [], ['old figure unless new figure']);
assert.deepEqual(a.traps, []);

// Pass 3: a taught line excuses only its own use of the word, not a later slip in the same answer.
const fee = 'fee unless the fee schedule | fee timing';
a = analyse('The fee schedule was explained.', 5, [], [fee]);
assert.deepEqual(a.traps, []);
a = analyse('The fee schedule was explained. I will still need a fee waiver.', 5, [], [fee]);
assert.deepEqual(a.traps, ['fee']);
a = analyse('It depends on the fee timing they described.', 5, [], [fee]);
assert.deepEqual(a.traps, []);
// Spoken forms, and no join through a function word.
const chat = 'gardenchat|garden chat';
a = analyse('here at Garden at the moment', 30, [chat], []);
assert.deepEqual(a.missed, ['gardenchat']);
a = analyse('I would use Garden chat for it', 30, [chat], []);
assert.deepEqual(a.hit, ['gardenchat']);
a = analyse('a co-pilot helped', 30, ['copilot'], []);
assert.deepEqual(a.hit, ['copilot']);
// Verb endings and US spellings.
a = analyse('we standardized it, then kept standardising', 30, ['standardise'], []);
assert.deepEqual(a.hit, ['standardise']);
a = analyse('monthly installments', 30, ['instalments'], []);
assert.deepEqual(a.hit, ['instalments']);
a = analyse('we used R.A.G. there', 5, [], ['rag$']);
assert.deepEqual(a.traps, ['rag']);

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
a = analyse('garden garden garden that that that that the the the the process process', 30, [], []);
assert.deepEqual(a.repeated, [{ word: 'garden', count: 3 }]);
// Filler rate only from 20 words up.
assert.equal(analyse('um one two three', 10, [], []).fillerRate, null);
a = analyse('um ' + 'word '.repeat(19), 30, [], []);
assert.equal(a.words, 20);
assert.equal(a.fillerRate, 5);

assert.equal(clock(92), '1:32');
assert.equal(clock(5), '0:05');

console.log('analyse tests: ok');
