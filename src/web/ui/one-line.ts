/**
 * Rows that never break into two lines (UI-14). An element of class `one-line` that is too wide
 * 1. gets smaller letters, down to 85 % and never below 12 px;
 * 2. then loses the parts marked `data-drop`, the highest number first;
 * 3. then ends in "…" (its CSS).
 * All rows are measured together, so a long list costs a few layouts, not one per row; a row is
 * measured again only when its text or the window's width changes.
 */
const SMALLEST_SHARE = 0.85;
const SMALLEST_PX = 12;
/** A part can be marked 1 (goes last) to 3 (goes first). */
const MOST_DROPS = 3;

/** What a row held when it was measured; the first child tells a redrawn row with the same text. */
const measured = new WeakMap<HTMLElement, { key: string; first: Node | null }>();

type Row = { element: HTMLElement; base: number; dropped: number };

const tooWide = (element: HTMLElement): boolean => element.scrollWidth > element.clientWidth + 1;

function shrink(rows: Row[]): Row[] {
  const sizes = rows.map(({ element, base }) => {
    const share = element.clientWidth / Math.max(1, element.scrollWidth);
    // A little less than the exact share: letters do not shrink evenly.
    return Math.max(base * SMALLEST_SHARE, Math.min(base, SMALLEST_PX), Math.floor(base * share * 9.8) / 10);
  });
  rows.forEach(({ element }, index) => { element.style.fontSize = `${sizes[index]}px`; });
  return rows.filter(({ element }) => tooWide(element));
}

export function fitOneLine(elements: Iterable<HTMLElement>): void {
  const all = Array.from(elements);
  for (const element of all) {
    element.style.removeProperty('font-size');
    element.querySelectorAll('.is-dropped').forEach((part) => part.classList.remove('is-dropped'));
  }
  let rows: Row[] = all.filter(tooWide)
    .map((element) => ({ element, base: parseFloat(getComputedStyle(element).fontSize) || 14, dropped: 0 }));
  rows = shrink(rows);
  for (let level = MOST_DROPS; level > 0 && rows.length; level--) {
    const having = rows.filter(({ element }) => element.querySelector(`[data-drop="${level}"]`));
    if (!having.length) continue;
    for (const { element } of having) {
      element.style.removeProperty('font-size');
      element.querySelectorAll(`[data-drop="${level}"]`).forEach((part) => part.classList.add('is-dropped'));
    }
    const still = shrink(having.filter(({ element }) => tooWide(element)));
    rows = rows.filter((row) => !having.includes(row) || still.includes(row));
  }
}

let scheduled = false;

function fitChanged(): void {
  scheduled = false;
  const width = window.innerWidth;
  const changed: HTMLElement[] = [];
  const keys: string[] = [];
  document.querySelectorAll<HTMLElement>('.one-line').forEach((element) => {
    if (element.closest('.view-panel:not(.active)')) return;
    const key = `${width}|${element.textContent}`;
    const last = measured.get(element);
    if (last?.key === key && last.first === element.firstChild) return;
    changed.push(element);
    keys.push(key);
  });
  // Not drawn yet (a closed window): measured when it opens.
  const drawn = changed.map((element) => element.clientWidth > 0);
  fitOneLine(changed.filter((_, index) => drawn[index]));
  changed.forEach((element, index) => { if (drawn[index]) measured.set(element, { key: keys[index]!, first: element.firstChild }); });
}

function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(fitChanged);
}

/** Keeps every `one-line` row on one line from now on. */
export function startOneLine(): void {
  if (typeof MutationObserver === 'undefined' || typeof requestAnimationFrame === 'undefined') return;
  if (document.body.dataset.oneLine) return;
  document.body.dataset.oneLine = '1';
  // Text and rows, plus the tab switch (a panel's class); its own font sizes are not watched. A
  // drawing holds no rows: the map's rings change theirs with every frame, and each time all rows
  // were looked at again (1,300 Talks, 2026-12-24).
  new MutationObserver((records) => {
    if (records.some(({ target }) => !(target instanceof SVGElement))) schedule();
  }).observe(document.body, { childList: true, characterData: true, subtree: true });
  if (typeof ResizeObserver !== 'undefined') {
    const sizes = new ResizeObserver(schedule);
    sizes.observe(document.body);
    document.querySelectorAll('.view-panel').forEach((panel) => sizes.observe(panel));
  }
  schedule();
}
