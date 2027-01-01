/**
 * The app's colors stand in one place (owner, 2026-12-25): violet is mine, yellow comes from others,
 * green is yes, red is delete or error, everything else is gray; an appearance changes only the paper.
 */
import * as fs from 'fs';
import * as path from 'path';
import { MAP_COLORS } from '../../web/ui/map-colors';
import { COLOR_SCHEMES } from '../../web/ui/ui-settings-storage';

const css = fs.readFileSync(path.join(__dirname, '../../web/styles/main.css'), 'utf8');
const split = css.indexOf(':root {\n  /* Typography */');
const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
const [colors, rules] = [withoutComments(css.slice(0, split)), withoutComments(css.slice(split))];
const night = colors.indexOf('@media (prefers-color-scheme: dark)');
const classic = colors.indexOf(':root[data-text-color="classic"]');

type Tokens = Record<string, string>;
const read = (text: string): Tokens => Object.fromEntries([...text.matchAll(/(--[a-z0-9-]+): ([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]));
const paper = (text: string, scheme: string): Tokens => read(new RegExp(`\\[data-color-scheme="${scheme}"\\] \\{([^}]*)\\}`).exec(text)![1]!);
const base = (text: string): Tokens => read(/:root \{([^}]*)\}/.exec(text)![1]!);
const day = colors.slice(0, night);
const dark = colors.slice(night, classic);

function tokensFor(mode: 'day' | 'night', scheme: string, text: 'color' | 'classic'): (name: string) => string {
  const tokens = { ...base(day), ...(mode === 'night' ? base(dark) : {}), ...paper(mode === 'day' ? day : dark, scheme),
    ...(text === 'classic' ? read(/\{([^}]*)\}/.exec(colors.slice(classic))![1]!) : {}) };
  const value = (name: string): string => {
    const found = tokens[name];
    if (!found) throw new Error(`no ${name}`);
    const alias = /^var\((--[a-z0-9-]+)\)$/.exec(found);
    return alias ? value(alias[1]!) : found;
  };
  return value;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((part) => (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string): number => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

const PAPERS = ['--surface', '--bg-subtle', '--bg-muted'];
const WORDS = ['--text-primary', '--text-secondary', '--text-tertiary', '--accent-text', '--success-text', '--danger', '--incoming-text'];
const READABLE: Array<[string, string]> = [
  ...PAPERS.flatMap((ground) => [...WORDS, '--accent'].map((word): [string, string] => [word, ground])),
  ...['--accent-soft', '--incoming-soft'].flatMap((ground) => ['--text-primary', '--text-secondary', '--text-tertiary', '--accent-text', '--success-text'].map((word): [string, string] => [word, ground])),
  ['--title-out', '--accent-soft'], ['--title-in', '--incoming-soft'], ['--incoming-text', '--incoming-soft'], ['--title-out', '--surface'], ['--title-in', '--bg-muted'],
  ['--on-accent', '--accent'], ['--on-accent', '--accent-hover'], ['--on-accent', '--success'], ['--on-accent', '--danger'], ['--on-incoming', '--incoming'],
  ['--success-text', '--success-soft'], ['--danger', '--danger-soft'],
  ['--on-bubble-sent', '--bubble-sent'], ['--text-primary', '--bubble-received'], ['--text-secondary', '--bubble-received'],
  ['--text-primary', '--auto-chosen'], ['--text-primary', '--manual-chosen'], ['--text-primary', '--auto-soft'], ['--text-primary', '--manual-soft'],
  ['--map-paper', '--map-place'], ['--map-paper', '--map-match'], ['--map-paper', '--map-me'], ['--map-ink', '--map-other'],
];

describe('the colors of the app', () => {
  for (const mode of ['day', 'night'] as const) {
    for (const scheme of COLOR_SCHEMES) {
      for (const text of ['color', 'classic'] as const) {
        it(`can be read: ${scheme}, ${mode}, ${text} text`, () => {
          const value = tokensFor(mode, scheme, text);
          const faint = READABLE.map(([word, ground]) => [`${word} on ${ground}`, contrast(value(word), value(ground))] as const)
            .filter(([, ratio]) => ratio < 4.5).map(([pair, ratio]) => `${pair}: ${ratio.toFixed(2)}`);
          expect(faint).toEqual([]);
        });
      }
    }
  }

  it('are numbers in the first part of main.css only', () => {
    const loose = rules.split('\n').filter((line) => !/^\s*(--shadow-|box-shadow:|text-shadow:)/.test(line))
      .map((line) => line.replace(/(box|text)-shadow: [^;]*;/g, ''))
      .filter((line) => /[:\s,(]#[0-9a-fA-F]{3,8}\b(?=[^{]*$)|rgba?\(|: *(white|black)\b/.test(line));
    expect(loose.map((line) => line.trim())).toEqual([]);
  });

  it('are named: every color a rule or a view asks for is there', () => {
    const known = new Set([...css.matchAll(/(--[a-z0-9-]+):/g)].map((match) => match[1]));
    const ui = path.join(__dirname, '../../web/ui');
    const views = fs.readdirSync(ui).filter((name) => name.endsWith('.ts')).map((name) => fs.readFileSync(path.join(ui, name), 'utf8')).join('\n');
    // Set by code on the element, or in startup-head.js.
    const inline = [...views.matchAll(/(--[a-z0-9-]+)[:'"]/g)].map((match) => match[1]);
    const asked = [...`${css}${views}`.matchAll(/var\((--[a-z0-9-]+)\)/g)].map((match) => match[1]!);
    expect([...new Set(asked)].filter((name) => !known.has(name) && !inline.includes(name) && !name.startsWith('--start-'))).toEqual([]);
  });

  it('are set once in a rule: a second text color once made the yellow warning white on yellow', () => {
    const twice = [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => (body!.match(/(^|[;\s])color:/g) ?? []).length > 1);
    expect(twice.map(([, selector]) => selector!.trim())).toEqual([]);
  });

  it('never stand alone where red-green color blindness would see one color', () => {
    // Away is an empty ring beside the full dot of online; good and bad news carry a sign.
    expect(rules).toMatch(/\.presence-indicator\.away \{[^}]*background: transparent;[^}]*box-shadow: inset/);
    for (const kind of ['success', 'error, .warning']) expect(rules).toMatch(new RegExp(`\\.notification[^{]*\\.${kind}[^{]*::before \\{ content: '`));
  });

  it('are the same on the map, whose canvas cannot read them', () => {
    const value = tokensFor('day', 'goldenHour', 'color');
    expect(MAP_COLORS).toEqual({ me: value('--map-me'), place: value('--map-place'), paper: value('--map-paper') });
  });

  it('start with the page: startup-head.js knows every appearance and the classic text', () => {
    const start = fs.readFileSync(path.join(__dirname, '../../../public/startup-head.js'), 'utf8');
    for (const scheme of COLOR_SCHEMES) expect(start).toContain(`scheme === '${scheme}'`);
    expect(start).toContain("setAttribute('data-text-color', 'classic')");
  });

  // BUG-4: the status line changes every 8 seconds for as long as the app is open. Its fade drew 21 pictures each
  // time, 90 in half a minute on a phone where nothing happens, instead of 4.
  it('the changing status line does not fade', () => {
    const rules = [...css.matchAll(/([^{}]*\.status-fact\b[^{}]*)\{([^}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(1);
    for (const [, selector, body] of rules) expect(`${selector!.trim()} ${body}`).not.toMatch(/animation|transition/);
  });
});
