/**
 * stage2/95-nearby-screens (2026-11-29): after Tom sent Jerry a Talk, the exchange log knew Jerry
 * without a name, and Tom's Nearby row for him turned "Unknown" instead of his signed card's name.
 */
import { personRowName, type PersonRowSummary } from '../../web/ui/person-row-data';

const stats = { totalTalks: 1, matches: 0, sent: 1, received: 0 };

describe('personRowName', () => {
  it('keeps the card name when the exchange log has no name', () => {
    const summary: PersonRowSummary = { stats, displayName: 'Unknown' };
    expect(personRowName(summary, 'Jerry Screens')).toBe('Jerry Screens');
    expect(personRowName(undefined, 'Jerry Screens')).toBe('Jerry Screens');
  });

  it('treats the "Unknown" placeholder as no name', () => {
    expect(personRowName({ stats, displayName: 'Unknown', stageName: 'Unknown' }, 'Jerry Screens')).toBe('Jerry Screens');
  });

  it('prefers my nickname, then the name the exchange log knows', () => {
    expect(personRowName({ stats, displayName: 'Jer', nickname: 'Jer', stageName: 'Jerry' }, 'Jerry Screens')).toBe('Jer');
    expect(personRowName({ stats, displayName: 'Jerry', stageName: 'Jerry' }, 'Jerry Screens')).toBe('Jerry');
  });

  it('says Unknown only when nobody has a name', () => {
    expect(personRowName({ stats, displayName: 'Unknown' }, '')).toBe('Unknown');
  });
});
