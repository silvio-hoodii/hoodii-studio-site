/* WHICH WORKOUT IS NEXT, and where he is in the 12 weeks. The next one is always the one after the last one he
 * did, whatever the weekday: a missed morning moves nothing and skips nothing. Pure (rotation.test.ts). */
export const ROTATION = ['w1', 'w2', 'w3'] as const;
export type DayKey = (typeof ROTATION)[number];
export const isDay = (k: unknown): k is DayKey => typeof k === 'string' && (ROTATION as readonly string[]).includes(k);

export function dayAfter(last: string | null | undefined): DayKey {
  const i = ROTATION.indexOf(last as DayKey);
  return ROTATION[i < 0 ? 0 : (i + 1) % ROTATION.length]!;
}

const at = (d: string) => Date.parse(`${d}T12:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** 0 before it starts, 1 to 12 during it, 13 after it. */
export function weekOf(date: string, start: string, end: string): number {
  if (date < start) return 0;
  if (date > end) return weeks(start, end) + 1;
  return Math.floor((at(date) - at(start)) / (7 * 86400000)) + 1;
}
export const weeks = (start: string, end: string): number => Math.ceil((at(end) - at(start) + 86400000) / (7 * 86400000));

/** The Mondays of the program, for the calendar. */
export function mondays(start: string, end: string): string[] {
  return Array.from({ length: weeks(start, end) }, (_, i) => iso(at(start) + i * 7 * 86400000));
}
/** Monday to Friday of the week that starts on `monday`. */
export const weekdays = (monday: string): string[] => Array.from({ length: 5 }, (_, i) => iso(at(monday) + i * 86400000));
