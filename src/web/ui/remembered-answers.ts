/**
 * What the chatbot remembers of my answers (OPEN-106 step 2e v), for the rows of the Me tab: the
 * device graph's remembered answers (`graph.remembered`), changed there (`graph.changeRemembered`).
 * A row knows its question's words and my answer; both are what a remembered answer is found by.
 */
import type { RememberedAnswer } from '../../core/device-graph/answers';
import { getAutoAnswerScope } from './ui-settings-storage';

/* eslint-disable @typescript-eslint/no-explicit-any */

type CoreCall = (request: any) => Promise<any>;
/** 🤖 the chatbot gives this answer next time · ✋ I am asked again. */
export type AnswerMode = 'auto' | 'manual';

let core: CoreCall | null = null;
let remembered: RememberedAnswer[] = [];
let readAt = 0;
let reading: Promise<boolean> | null = null;
let later: Promise<boolean> | null = null;
let changes = 0;

/** Set by the app once the core has a device graph. */
export function setRememberedAnswersSource(call: CoreCall | null): void {
  core = call;
  remembered = [];
  readAt = 0;
  reading = null;
  later = null;
}

/**
 * Reads the list again if it is older than `maxAgeMs`; resolves true when it changed. Reading them
 * all takes the core many small reads, so not at every redraw.
 */
export function refreshRememberedAnswers(maxAgeMs: number): Promise<boolean> {
  if (!core) return Promise.resolve(false);
  if (later && maxAgeMs > 0) return later;
  if (Date.now() - readAt < maxAgeMs) return Promise.resolve(false);
  if (reading) return reading;
  const [call, before] = [core, changes];
  const run = call({ name: 'graph.remembered' }).then((items: RememberedAnswer[]) => {
    // What I changed meanwhile is newer than this reading.
    if (call !== core || before !== changes || !Array.isArray(items)) return false;
    readAt = Date.now();
    if (JSON.stringify(items) === JSON.stringify(remembered)) return false;
    remembered = items;
    return true;
  }, () => false).finally(() => { if (reading === run) reading = null; });
  reading = run;
  return run;
}

/**
 * My answers just changed: the list must be read after that. One read less than `maxAgeMs` ago, or
 * being read now, may not have the change; it is then read again when that time is over (TEST-11).
 */
export function refreshRememberedAnswersAfterChange(maxAgeMs: number): Promise<boolean> {
  if (!core || later) return later ?? Promise.resolve(false);
  const age = Date.now() - readAt;
  if (!reading && age >= maxAgeMs) return refreshRememberedAnswers(0);
  const call = core;
  const wait = new Promise<void>((resolve) => { setTimeout(resolve, reading ? maxAgeMs : maxAgeMs - age); });
  const run: Promise<boolean> = wait.then(() => reading).then(() => {
    if (later === run) later = null;
    return call === core ? refreshRememberedAnswers(0) : false;
  });
  later = run;
  return run;
}

const words = (text: unknown): string => String(text ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** The remembered answers behind one Me row; a tag is its own answer, so its question is enough. */
function behind(question: string, answer: string, isTag: boolean): RememberedAnswer[] {
  return remembered.filter((item) => words(item.questionText) === words(question)
    && (isTag || item.answerTexts.some((text) => words(text) === words(answer))));
}

/** null: the chatbot remembers nothing about it (a Talk of mine, or an answer from before). */
export function answerModeOf(question: string, answer: string, isTag: boolean): AnswerMode | null {
  const items = behind(question, answer, isTag);
  return !items.length ? null : items.some((item) => item.reuse !== 'once') ? 'auto' : 'manual';
}

/** Sets 🤖 (as far as "Auto answer scope" in Settings says) or ✋ wherever I gave this answer. */
export async function setAnswerMode(question: string, answer: string, isTag: boolean, mode: AnswerMode): Promise<boolean> {
  const call = core;
  const items = behind(question, answer, isTag).filter((item) => (item.reuse === 'once') !== (mode === 'manual'));
  if (!call || !items.length) return false;
  changes += 1;
  const reuse = mode === 'manual' ? 'once' : getAutoAnswerScope() === 'whenever' ? 'whenever' : 'auto';
  remembered = remembered.map((item) => (items.includes(item) ? { ...item, reuse } : item));
  let done = true;
  // One after the other: two of them can change the same list.
  for (const item of items) {
    done = await call({ name: 'graph.changeRemembered', key: item.key, change: { reuse } }).then((result: { ok?: boolean }) => result?.ok !== false, () => false) && done;
  }
  // The keys are others now (one situation, or every Talk that asks it).
  readAt = 0;
  return done;
}

/** The chatbot forgets every answer and asks again; my answers themselves stay. */
export async function forgetRememberedAnswers(): Promise<boolean> {
  if (!core) return false;
  changes += 1;
  remembered = [];
  return core({ name: 'graph.changeRemembered', key: '*', change: { forget: true } }).then((result: { ok?: boolean }) => result?.ok !== false, () => false);
}
