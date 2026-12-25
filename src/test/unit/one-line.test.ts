/** @jest-environment jsdom */
/** UI-14: a row never breaks; it gets smaller, then says less, then ends in an ellipsis (its CSS). */
import { fitOneLine, startOneLine } from '../../web/ui/one-line';

/** jsdom has no layout: 1 px of width per letter and pixel of font size, at half width. */
function row(html: string, width: number): HTMLElement {
  const element = document.createElement('div');
  element.className = 'one-line';
  element.innerHTML = html;
  document.body.append(element);
  const text = (): string => Array.from(element.childNodes)
    .filter((node) => !(node instanceof Element && node.classList.contains('is-dropped')))
    .map((node) => node.textContent).join('');
  Object.defineProperty(element, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(element, 'scrollWidth', { get: () => Math.max(width, text().length * (parseFloat(element.style.fontSize) || 16) * 0.5) });
  return element;
}

const dropped = (element: HTMLElement): string[] => Array.from(element.querySelectorAll('.is-dropped')).map((part) => part.textContent || '');

beforeEach(() => { document.body.innerHTML = '<style>.one-line { font-size: 16px; }</style>'; });

it('leaves a row that fits alone', () => {
  const element = row('ten chars!', 80);
  fitOneLine([element]);
  expect(element.style.fontSize).toBe('');
});

it('makes the letters a little smaller before it drops anything', () => {
  const element = row('ten chars!<span data-drop="1">!</span>', 80);
  fitOneLine([element]);
  expect(parseFloat(element.style.fontSize)).toBeGreaterThanOrEqual(13.6);
  expect(parseFloat(element.style.fontSize)).toBeLessThan(16);
  expect(dropped(element)).toEqual([]);
});

it('drops the least important part first, and only as many as needed', () => {
  const element = row('Leo<span data-drop="1"> 5 matches</span><span data-drop="2"> 5 Talks</span><span data-drop="3"> last seen today</span>', 130);
  fitOneLine([element]);
  expect(dropped(element)).toContain(' last seen today');
  expect(dropped(element)).not.toContain(' 5 matches');
});

it('never goes below 85 % and keeps the last part, whatever is left is cut by the ellipsis', () => {
  const element = row('a very long title that cannot fit at all', 60);
  fitOneLine([element]);
  expect(parseFloat(element.style.fontSize)).toBeCloseTo(13.6);
});

it('starts afresh each time: a wider window brings everything back', () => {
  const element = row('ten chars!<span data-drop="1">more and more</span>', 80);
  fitOneLine([element]);
  expect(dropped(element)).toHaveLength(1);
  Object.defineProperty(element, 'clientWidth', { value: 800 });
  fitOneLine([element]);
  expect(dropped(element)).toEqual([]);
  expect(element.style.fontSize).toBe('');
});

it('looks at the rows again when text changes, not for each frame of a drawing (the map\'s rings)', async () => {
  document.body.innerHTML = '<svg><g></g></svg><div class="one-line">Ann</div>';
  // Not jsdom's own frames: one still due when the test ends crashes the process.
  window.requestAnimationFrame = (run) => { setTimeout(() => run(0), 0); return 0; };
  const frame = () => new Promise((resolve) => setTimeout(resolve, 20));
  startOneLine();
  await frame();
  const looks = jest.spyOn(document, 'querySelectorAll');
  document.querySelector('g')!.replaceChildren(document.createElementNS('http://www.w3.org/2000/svg', 'circle'));
  await frame();
  expect(looks).not.toHaveBeenCalled();
  document.querySelector('.one-line')!.textContent = 'Ann B.';
  await frame();
  expect(looks).toHaveBeenCalledWith('.one-line');
  looks.mockRestore();
});
