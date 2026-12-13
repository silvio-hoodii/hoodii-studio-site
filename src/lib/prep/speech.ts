/* What the recogniser heard, rebuilt from the whole result list of one session on every event.
 *
 * Never appended: Android Chrome is reported to resend earlier results, and some builds send each
 * final as the whole transcript so far ("hello", then "hello world"); appending doubled those words.
 * Pure, so the rules are tested in the build (speech.test.ts) and not only by a browser run.
 *
 * - A final whose words start with the words of the final before it replaces it.
 * - A final with the same words as the one before is dropped. Words, not letters: "no" after
 *   "I said no" is new speech.
 * - On Android, a final with confidence 0 is dropped only when its words repeat a confident final
 *   of the same event (react-speech-recognition drops all of them on Android; a phone reporting 0
 *   on real speech would then lose it with no sign, adversary pass 3, 2026-12-13).
 */
export type SpeechResult = { isFinal: boolean; 0: { transcript: string; confidence?: number } };

export type Heard = { finals: string[]; mid: string; skipped: number };

const words = (s: string) => s.toLowerCase().split(/\s+/).filter(Boolean);
const same = (a: string, b: string) => words(a).join(' ') === words(b).join(' ');
const startsWithWords = (a: string, b: string) => {
  const wa = words(a);
  const wb = words(b);
  return wb.length > 0 && wb.length <= wa.length && wb.every((w, i) => wa[i] === w);
};

export function heard(results: ArrayLike<SpeechResult | undefined>, android: boolean): Heard {
  const list: SpeechResult[] = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r) list.push(r);
  }
  const confident = list.filter((r) => r.isFinal && (r[0].confidence ?? 1) > 0).map((r) => r[0].transcript.trim());
  const finals: string[] = [];
  let mid = '';
  let skipped = 0;
  for (const r of list) {
    const said = r[0].transcript.trim();
    if (!said) continue;
    if (!r.isFinal) {
      mid += (mid ? ' ' : '') + said;
      continue;
    }
    if (android && r[0].confidence === 0 && confident.some((c) => same(c, said))) {
      skipped += 1;
      continue;
    }
    const prev = finals[finals.length - 1];
    if (prev !== undefined && startsWithWords(said, prev)) finals[finals.length - 1] = said;
    else if (prev === undefined || !same(prev, said)) finals.push(said);
  }
  return { finals, mid, skipped };
}
