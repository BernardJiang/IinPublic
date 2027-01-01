import SEA from 'gun/sea';
import {
  helperGrantTerms,
  isDelegateGrantInForce,
  isDelegateGrantRollback,
  isTrustedInviter,
  isTrustedTechSupportAuthorPub,
  mayInviteSinceFor,
  signDelegateGrant,
  verifyDelegateGrant,
  type TechSupportDelegateGrant,
} from '../../shared/techsupport-delegate';
import { signTargetedDelegateInvite, verifyTargetedDelegateInvite } from '../../shared/techsupport-delegate-invite';
import type { RecoveryAnchorRecord } from '../../shared/techsupport-recovery';

type Pair = { pub: string; priv: string; epub: string; epriv: string };
const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

describe('a helper who may invite (owner 2026-12-25, UI-35 b)', () => {
  let root: Pair; let lead: Pair; let helper: Pair; let stranger: Pair;
  let recovery: RecoveryAnchorRecord;

  /** The root key appoints; a test root counts as trusted through the recovery record. */
  const byRoot = (person: Pair, more: { mayInviteSince?: string; issuedAt?: string; expiresAt?: string; revokedAt?: string } = {}) =>
    signDelegateGrant({ delegatePub: person.pub, delegateUserId: 'lead', label: 'First', expiresAt: at(30), ...more }, root);
  const byLead = (own: TechSupportDelegateGrant, person = helper, more: { expiresAt?: string; revokedAt?: string } = {}, signer = lead) =>
    signDelegateGrant({
      delegatePub: person.pub, delegateUserId: 'helper', label: 'Second',
      ...helperGrantTerms(own, more.expiresAt ?? at(10)), ...(more.revokedAt ? { revokedAt: more.revokedAt } : {}),
    }, signer);
  const verify = (grant: unknown) => verifyDelegateGrant(grant, { recovery });
  /** What a phone knows: records by person. */
  const trusts = (person: Pair, ...known: TechSupportDelegateGrant[]) =>
    isTrustedTechSupportAuthorPub(person.pub, async (pub) => known.find((grant) => grant.delegatePub === pub) ?? null, recovery);

  beforeAll(async () => {
    [root, lead, helper, stranger] = await Promise.all([SEA.pair(), SEA.pair(), SEA.pair(), SEA.pair()]) as unknown as [Pair, Pair, Pair, Pair];
    recovery = { nextDmPub: root.pub, revokedDmPubs: [], revokedAnnouncementPubs: [] } as unknown as RecoveryAnchorRecord;
  });

  it('answers of the person they invited are trusted, through the hub\'s Dates too', async () => {
    const own = await byRoot(lead, { mayInviteSince: at(-1) });
    expect((await verify(own))?.mayInviteSince).toBe(own.mayInviteSince);
    const given = await byLead(own);
    expect(await verify(given)).toEqual(given);
    expect(await verify({ ...given, issuedAt: new Date(given.issuedAt), expiresAt: new Date(given.expiresAt) })).toEqual(given);
    expect(await trusts(helper, given, own)).toBe(true);
  });

  it('older apps still accept the grant itself: the right is signed apart from it', async () => {
    const own = await byRoot(lead, { mayInviteSince: at(-1) });
    const { mayInviteSince: _since, mayInviteSignature: _signature, ...plain } = own;
    expect(await verify(plain)).toEqual(plain);
  });

  it('nobody can give the right to themselves', async () => {
    const plain = await byRoot(lead);
    const forged = { ...plain, mayInviteSince: at(-1), mayInviteSignature: String(await SEA.sign('x', lead)) };
    expect((await verify(forged))?.mayInviteSince).toBeUndefined();
    expect(await verify(await byLead(forged as TechSupportDelegateGrant))).toBeNull();
    // A right taken from another issue of the same grant does not fit.
    const earlier = await byRoot(lead, { mayInviteSince: at(-1), issuedAt: at(-1) });
    expect((await verify({ ...plain, mayInviteSince: earlier.mayInviteSince, mayInviteSignature: earlier.mayInviteSignature }))?.mayInviteSince).toBeUndefined();
  });

  it('the people they invited cannot invite others, and nobody can sign in their name', async () => {
    const own = await byRoot(lead, { mayInviteSince: at(-1) });
    const given = await byLead(own);
    const third = await signDelegateGrant({ delegatePub: stranger.pub, delegateUserId: 'third', label: '', issuedAt: at(0), expiresAt: at(1), viaJson: JSON.stringify(given) }, helper);
    expect(await verify(third)).toBeNull();
    expect(await verify(await byLead(own, stranger, {}, helper))).toBeNull();
    expect(await verify({ ...given, viaJson: '{' })).toBeNull();
    expect(await verify(await byLead(own, root))).toBeNull();
  });

  it('what they give never lasts longer than their own grant', async () => {
    const own = await byRoot(lead, { mayInviteSince: at(-1), expiresAt: at(5) });
    expect((await byLead(own, helper, { expiresAt: at(60) })).expiresAt).toBe(own.expiresAt);
    const longer = await signDelegateGrant({ delegatePub: helper.pub, delegateUserId: 'helper', label: '', issuedAt: at(0), expiresAt: at(6), viaJson: JSON.stringify(own) }, lead);
    expect(await verify(longer)).toBeNull();
  });

  it('ends with their own grant: revoked, or issued again without the right', async () => {
    const own = await byRoot(lead, { mayInviteSince: at(-2), issuedAt: at(-2) });
    const given = await byLead(own);
    const revoked = await byRoot(lead, { issuedAt: own.issuedAt, expiresAt: own.expiresAt, revokedAt: at(0) });
    expect(await trusts(helper, given, revoked)).toBe(false);
    const without = await byRoot(lead, { issuedAt: at(-1) });
    expect(await trusts(helper, given, without)).toBe(false);
    expect(await trusts(lead, without)).toBe(true);
  });

  it('a renewal keeps their people; a new start after an end does not bring them back', async () => {
    const own = await byRoot(lead, { mayInviteSince: at(-2), issuedAt: at(-2) });
    const given = await byLead(own);
    const renewed = await byRoot(lead, { mayInviteSince: mayInviteSinceFor(own), expiresAt: at(60) });
    expect(renewed.mayInviteSince).toBe(own.mayInviteSince);
    expect(isDelegateGrantInForce(given, renewed)).toBe(true);
    const revoked = await byRoot(lead, { issuedAt: own.issuedAt, expiresAt: own.expiresAt, revokedAt: at(0) });
    const later = new Date(Date.now() + 60_000);
    const again = await byRoot(lead, { mayInviteSince: mayInviteSinceFor(revoked, later), issuedAt: later.toISOString() });
    expect(isDelegateGrantInForce(given, again, later)).toBe(false);
  });

  it('the root key stands above them: a person it appointed or sent away stays so', async () => {
    const own = await byRoot(lead, { mayInviteSince: at(-2), issuedAt: at(-2) });
    const given = await byLead(own);
    const direct = await byRoot(helper, { issuedAt: at(-1) });
    const sentAway = await byRoot(helper, { issuedAt: at(-1), revokedAt: at(0) });
    expect(isDelegateGrantRollback(direct, given)).toBe(true);
    expect(isDelegateGrantRollback(sentAway, given)).toBe(true);
    expect(isDelegateGrantRollback(given, await byRoot(helper, { issuedAt: given.issuedAt, revokedAt: at(1) }))).toBe(false);
    // Leaving out the right on the way does not take it away.
    const { mayInviteSince: _since, mayInviteSignature: _signature, ...stripped } = own;
    expect(isDelegateGrantRollback(own, stripped)).toBe(true);
    expect(isDelegateGrantRollback(stripped, own)).toBe(false);
  });

  it('an invitation from them is accepted while their right lasts', async () => {
    // Issued yesterday: a grant made in the same millisecond as the one below would not be the older one.
    const own = await byRoot(lead, { mayInviteSince: at(-2), issuedAt: at(-1) });
    const invite = (viaJson?: string) => signTargetedDelegateInvite({ targetPub: helper.pub, targetUserId: 'helper', randomSecret: () => 'random-secret', viaJson }, lead);
    const sent = await verifyTargetedDelegateInvite(await invite(JSON.stringify(own)));
    const knows = (grant: TechSupportDelegateGrant | null) => async () => grant;
    expect(await isTrustedInviter(sent!, knows(own), recovery)).toBe(true);
    expect(await isTrustedInviter(sent!, knows(null), recovery)).toBe(true);
    expect(await isTrustedInviter(sent!, knows(await byRoot(lead)), recovery)).toBe(false);
    expect(await isTrustedInviter((await verifyTargetedDelegateInvite(await invite()))!, knows(own), recovery)).toBe(false);
    expect(await isTrustedInviter({ masterPub: stranger.pub, viaJson: JSON.stringify(own) }, knows(own), recovery)).toBe(false);
  });
});
