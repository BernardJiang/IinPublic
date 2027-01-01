/**
 * @jest-environment jsdom
 */
import { watchDayAndNight } from '../../web/ui/day-and-night';

// UI-48: on Android the app says when day turns to night, and only the dark rules follow.
describe('day and night from the Android app', () => {
  const medias = () => Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules))
    .filter((rule): rule is CSSMediaRule => 'media' in rule).map((rule) => rule.media.mediaText);
  const say = (night: boolean) => {
    (window as any).__iinpublicNight = night;
    window.dispatchEvent(new Event('iinpublic-night-change'));
  };
  const style = (css: string) => { const element = document.createElement('style'); element.textContent = css; document.head.append(element); };

  it('leaves the browser its own answer until the app says something, then follows the app both ways', () => {
    style('a { color: red } @media (prefers-color-scheme: dark) { a { color: pink } } @media (max-width: 400px) { a { color: blue } }');
    watchDayAndNight();
    expect(medias()).toEqual(['(prefers-color-scheme: dark)', '(max-width: 400px)']);
    say(true);
    expect(medias()).toEqual(['all', '(max-width: 400px)']);
    say(false);
    expect(medias()).toEqual(['not all', '(max-width: 400px)']);
    // Styles that come later (a part of the app loaded on demand) follow too.
    style('@media (prefers-color-scheme: dark) { b { color: white } }');
    say(true);
    expect(medias()).toEqual(['all', '(max-width: 400px)', 'all']);
  });
});
