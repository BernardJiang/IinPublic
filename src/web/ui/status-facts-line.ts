/**
 * The top bar's second line on a page that is not narrowed (UI-15): one fact at a time
 * (`src/core/status-facts.ts`), changing about every 8 seconds. It stands still while touched,
 * pointed at or focused, and for people who asked for less motion. It is no live region, so a
 * screen reader reads it only when it is reached.
 */
import type { StatusFact } from '../../core/status-facts';
import { openMapPerson, openOnlinePeople } from './graph-focus';
import { escapeHtml } from './ui-formatters';
import type { UiTranslationKey } from './ui-translations';

type Text = (key: UiTranslationKey) => string;

export const FACT_SHOWN_MS = 8_000;

const FACT_TEXT: Record<StatusFact['id'], { one: UiTranslationKey; many: UiTranslationKey }> = {
  'new-answers': { one: 'factNewAnswer', many: 'factNewAnswers' },
  waiting: { one: 'factWaitingOne', many: 'factWaiting' },
  'last-match': { one: 'factLastMatch', many: 'factLastMatch' },
  'most-alike': { one: 'factMostAlikeOne', many: 'factMostAlike' },
  'top-tag': { one: 'factTopTag', many: 'factTopTag' },
  online: { one: 'factOnline', many: 'factOnline' },
};

export function statusFactText(fact: StatusFact, text: Text): string {
  return text(FACT_TEXT[fact.id][fact.count === 1 ? 'one' : 'many'])
    .replace('{count}', String(fact.count))
    .replace('{name}', () => fact.person?.name ?? '')
    .replace('{title}', () => fact.title ?? '');
}

/** What a tap opens is in the markup (graph-focus.ts follows `.graph-link`), except a person or a tab. */
export function statusFactHtml(fact: StatusFact, text: Text): string {
  // The match's Talk is the part to leave out when the bar is narrow (one-line.ts).
  const words = escapeHtml(statusFactText(fact, text)).replace(fact.id === 'last-match' ? / · .*$/su : /$^/, '<span data-drop="1">$&</span>');
  const own = `data-testid="status-fact" data-fact="${fact.id}" data-count="${fact.count}"`;
  if (fact.id === 'online') {
    const label = escapeHtml(text('factOnlineNearby').replace('{count}', String(fact.count)));
    return `<span class="status-fact graph-link" ${own} role="link" tabindex="0" aria-label="${label}" title="${label}">${words}</span>`;
  }
  const target = fact.talkIds
    ? ` data-topic="${escapeHtml(text('factNewAnswersTopic'))}" data-talk-ids="${escapeHtml(fact.talkIds.join(' '))}"`
    : fact.peerIds
      ? ` data-topic="${escapeHtml(fact.title ?? '')}" data-peer-ids="${escapeHtml(fact.peerIds.join(' '))}"`
      : fact.person
        ? ` data-person-id="${escapeHtml(fact.person.id)}" data-person-name="${escapeHtml(fact.person.name)}"`
        : '';
  return `<span class="status-fact graph-link" ${own}${target} role="link" tabindex="0">${words}</span>`;
}

let shown: { element: HTMLElement; facts: StatusFact[]; text: Text; index: number } | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let heldUntil = 0;
const bound = new WeakSet<HTMLElement>();

const lessMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function draw(): void {
  if (!shown) return;
  const fact = shown.facts[shown.index];
  const html = fact ? statusFactHtml(fact, shown.text) : '';
  if (shown.element.dataset.drawn !== html) {
    shown.element.innerHTML = html;
    shown.element.dataset.drawn = html;
  }
  shown.element.hidden = !html;
}

function next(): void {
  if (!shown || shown.facts.length < 2 || document.hidden || Date.now() < heldUntil || lessMotion()) return;
  if (shown.element.matches(':hover') || shown.element.contains(document.activeElement)) return;
  shown.index = (shown.index + 1) % shown.facts.length;
  draw();
}

function bind(element: HTMLElement): void {
  if (bound.has(element)) return;
  bound.add(element);
  element.addEventListener('pointerdown', () => { heldUntil = Date.now() + FACT_SHOWN_MS; });
  element.addEventListener('click', (event) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>('.status-fact');
    if (!link) return;
    if (link.dataset.personId) openMapPerson(link.dataset.personId, link.dataset.personName || '');
    else if (link.dataset.fact === 'waiting') document.querySelector<HTMLElement>('.nav-btn[data-view="talks"]')?.click();
    else if (link.dataset.fact === 'online') openOnlinePeople();
  });
}

/** Shows these facts from now on; the one on screen stays until its time is over, if it still holds. */
export function showStatusFacts(element: HTMLElement, facts: StatusFact[], text: Text): void {
  bind(element);
  const current = shown?.facts[shown.index]?.id;
  const index = Math.max(0, facts.findIndex((fact) => fact.id === current));
  shown = { element, facts, text, index };
  element.dataset.facts = facts.map((fact) => `${fact.id}:${fact.count}`).join(' ');
  draw();
  timer ??= setInterval(next, FACT_SHOWN_MS);
}

/** The page is narrowed, or has no facts: the line belongs to something else. */
export function stopStatusFacts(element: HTMLElement): void {
  shown = null;
  delete element.dataset.drawn;
  delete element.dataset.facts;
  if (timer) clearInterval(timer);
  timer = undefined;
}
