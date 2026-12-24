/** @jest-environment jsdom */
import { applyStarterSections, forgetStarterSections, toggleStarterSection } from '../../web/ui/starter-sections';
import { drawRowsKeyed } from '../../web/ui/render-rows-keyed';
import { starterChipsScrolledPast } from '../../web/ui/tag-chip-fly';

const chip = (id: string) => `<div id="${id}" class="talk-tag-chip talk-incoming-new" data-starter-tag="true"></div>`;
const section = (id: string) => `<div class="starter-tag-group-heading" data-starter-group="${id}"><span>${id}</span></div>
  <div class="talk-tag-chip-flow">${chip(`${id}-1`)}${chip(`${id}-2`)}</div>`;
const list = () => document.getElementById('talks-list')!;
const open = () => Array.from(list().querySelectorAll('[aria-expanded="true"]')).map((h) => (h as HTMLElement).dataset.starterGroup);
const draw = (...ids: string[]) => { list().innerHTML = ids.map(section).join(''); applyStarterSections(list()); };

beforeEach(() => {
  forgetStarterSections();
  document.body.innerHTML = '<div id="talks-list"></div><p id="other"></p>';
});

it('only the first section is open; when it is answered the next one opens by itself', () => {
  draw('food', 'movies', 'music');
  expect(open()).toEqual(['food']);
  expect(list().querySelectorAll('.is-closed')).toHaveLength(2);
  draw('movies', 'music');
  expect(open()).toEqual(['movies']);
});

// Two phones, 2026-12-24: "60 to answer · 16 mine", and none of the 16 on the page.
it('my own tags stay on the page when a section is used up', () => {
  const heading = (id: string) => `<div class="starter-tag-group-heading" data-starter-group="${id}">${id}</div>`;
  const drawKeyed = (...ids: string[]) => {
    drawRowsKeyed(list(), [
      ...ids.flatMap((id) => [heading(id), chip(`${id}-1`)]),
      '<div class="talks-direction-divider"></div>', '<div id="my-tag" class="talk-tag-chip talk-tag-out"></div>',
    ], '', { itemClass: 'talk-tag-chip', wrapperClass: 'talk-tag-chip-flow' });
    applyStarterSections(list());
  };
  drawKeyed('food', 'movies', 'music');
  drawKeyed('movies', 'music');
  expect(document.getElementById('my-tag')!.closest('.is-closed')).toBeNull();
  expect(open()).toEqual(['movies']);
  expect(document.getElementById('music-1')!.closest('.is-closed')).not.toBeNull();
});

it('a tap opens or closes a section and a redraw keeps that', () => {
  draw('food', 'movies');
  expect(toggleStarterSection(list().querySelector<HTMLElement>('[data-starter-group="movies"] span')!)).toBe(true);
  draw('food', 'movies');
  expect(open()).toEqual(['food', 'movies']);
  toggleStarterSection(list().querySelector<HTMLElement>('[data-starter-group="food"]')!);
  expect(open()).toEqual(['movies']);
  expect(toggleStarterSection(document.getElementById('other')!)).toBe(false);
});

it('liking a tag passes the ones above it that were in sight, never those of a closed section', () => {
  draw('food', 'movies');
  toggleStarterSection(list().querySelector<HTMLElement>('[data-starter-group="movies"]')!);
  expect(starterChipsScrolledPast(document.getElementById('movies-2')!).map((c) => c.id)).toEqual(['food-1', 'food-2', 'movies-1']);
  toggleStarterSection(list().querySelector<HTMLElement>('[data-starter-group="food"]')!);
  expect(starterChipsScrolledPast(document.getElementById('movies-2')!).map((c) => c.id)).toEqual(['movies-1']);
});
