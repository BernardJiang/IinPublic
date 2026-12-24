/**
 * The starter tags' sections open and close (UI-9): "🍜 Food & drink 8 ▾". The first one is open, so
 * when its last tag is answered the next one opens by itself; the others wait closed. A tap on a
 * heading opens or closes it, for this visit.
 */
const chosen = new Map<string, boolean>();

const HEADING = '.starter-tag-group-heading';
const CHIPS = 'talk-tag-chip-flow';

/** Shows or hides each section's chips; run after every draw of the Talks list. */
export function applyStarterSections(list: HTMLElement): void {
  // A redraw reuses the chips' wrappers in order (render-rows-keyed.ts). With one section answered,
  // the last closed one went to my own tags, and they were gone from the page (2026-12-24).
  list.querySelectorAll<HTMLElement>(`.${CHIPS}.is-closed`).forEach((chips) => {
    if (!chips.previousElementSibling?.matches(HEADING)) chips.classList.remove('is-closed');
  });
  list.querySelectorAll<HTMLElement>(HEADING).forEach((heading, index) => {
    const open = chosen.get(heading.dataset.starterGroup || '') ?? index === 0;
    heading.setAttribute('aria-expanded', String(open));
    const chips = heading.nextElementSibling;
    if (chips?.classList.contains(CHIPS)) chips.classList.toggle('is-closed', !open);
  });
}

/** A tap or key on a heading; false when `target` is not in one. */
export function toggleStarterSection(target: HTMLElement): boolean {
  const heading = target.closest<HTMLElement>(`#talks-list ${HEADING}`);
  const list = heading?.closest<HTMLElement>('#talks-list');
  if (!heading || !list) return false;
  chosen.set(heading.dataset.starterGroup || '', heading.getAttribute('aria-expanded') !== 'true');
  applyStarterSections(list);
  return true;
}

export function forgetStarterSections(): void {
  chosen.clear();
}
