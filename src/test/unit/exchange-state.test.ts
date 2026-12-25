/** @jest-environment jsdom */
/** The window's view of what passed between people, asked for each row of the Talks list. */
import * as exchanged from '../../core/device-graph/exchanged';
import { coExchangedPeers, resetExchangeStateForTests } from '../../web/services/exchange-state';

const talk = (n: number) => ({
  type: 'flow', language: 'en', title: `Walk ${n}`,
  questions: [{ id: 'q1', text: `Would you join walk number ${n}?`, answers: [{ id: 'yes', text: 'Yes', isMatch: true, isTerminal: true }, { id: 'no', text: 'No', isIgnore: true, isTerminal: true }] }],
});

afterEach(() => { jest.restoreAllMocks(); resetExchangeStateForTests(); });

it('names who I exchanged a Talk\'s content with', () => {
  const [{ atom }] = exchanged.exchangeAtoms(talk(1)) as [{ atom: string }];
  resetExchangeStateForTests({ peers: { ann: { exchanged: [atom], answered: [atom] }, bob: { exchanged: [atom], answered: [] } }, talks: {} });
  expect(coExchangedPeers(talk(1))).toEqual(['ann']);
  expect(coExchangedPeers(talk(2))).toEqual([]);
});

it('works a Talk out once, also in a list of 1,300 (M10, 2026-12-24)', () => {
  resetExchangeStateForTests({ peers: { ann: { exchanged: [], answered: ['x'] } }, talks: {} });
  const work = jest.spyOn(exchanged, 'exchangeAtoms');
  const list = Array.from({ length: 1_300 }, (_, n) => talk(n));
  for (let redraw = 0; redraw < 3; redraw += 1) list.forEach((row) => coExchangedPeers(row));
  expect(work).toHaveBeenCalledTimes(1_300);
});

it('works nothing out while nobody has answered anything', () => {
  resetExchangeStateForTests({ peers: { ann: { exchanged: ['x'], answered: [] } }, talks: {} });
  const work = jest.spyOn(exchanged, 'exchangeAtoms');
  expect(coExchangedPeers(talk(1))).toEqual([]);
  expect(work).not.toHaveBeenCalled();
});
