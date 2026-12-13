/* Shapes of a practice set as stored in prep_set.data. Loaded from outside the repo; nothing here
 * names an employer. */

export type Question = {
  id: string;
  interviewer: string;
  category: string;
  question: string;
  story: string[] | null;
  covers: string[];
  keywords: string[];
  traps: string[];
  followups: string[];
  prepared: string | null;
  his: boolean;
  partlyHis?: boolean;
  /** script: a prepared answer exists; shape: only what a good answer covers; his: only he has the facts. */
  mode?: 'script' | 'shape' | 'his';
  followupPrepared?: string;
};

export type MinePrompt = { key: string; group: string; prompt: string };

export type SetData = {
  interviewers?: { key: string; name: string; role?: string }[];
  questions: Question[];
  numbers: { value: string; meaning: string }[];
  values: string[];
  askThem: { text: string; to?: string | null }[];
  mine: MinePrompt[];
  trapPhrases: string[];
  /** The interview as typed with its own offset, e.g. 2026-12-16T09:30:00-05:00. */
  startsAtLocal?: string;
};

export type PrepSet = { id: string; title: string; startsAt: string | null; data: SetData };

export type Attempt = {
  id: number;
  qid: string;
  said: string;
  seconds: number;
  ticks: number[];
  stats: { words?: number; wpm?: number | null; fillerTotal?: number; hit?: string[]; missed?: string[]; traps?: string[] };
  feedback: string | null;
  createdAt: string;
};
