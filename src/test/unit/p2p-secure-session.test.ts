import { webcrypto } from 'node:crypto';
import {
  decryptSecureSessionJson,
  deriveSecureSession,
  encryptSecureSessionJson,
  generateSecureSessionOffer,
  pinnedIdentityAccepts,
  secureSessionTranscript,
} from '../../shared/p2p-secure-session';

Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });

describe('P2P encrypted stranger session', () => {
  async function pair(conversationId = 'conversation-1') {
    const aliceOffer = await generateSecureSessionOffer();
    const bobOffer = await generateSecureSessionOffer();
    const aliceEndpoint = { userId: 'alice', publicKey: 'pub-alice', ...aliceOffer.offer };
    const bobEndpoint = { userId: 'bob', publicKey: 'pub-bob', ...bobOffer.offer };
    const alice = await deriveSecureSession({
      conversationId,
      privateKey: aliceOffer.privateKey,
      local: aliceEndpoint,
      remote: bobEndpoint,
    });
    const bob = await deriveSecureSession({
      conversationId,
      privateKey: bobOffer.privateKey,
      local: bobEndpoint,
      remote: aliceEndpoint,
    });
    return { alice, bob, aliceEndpoint, bobEndpoint, aliceOffer, bobOffer };
  }

  it('derives the same transcript-bound key and hides application data from passive listeners', async () => {
    const { alice, bob } = await pair();
    expect(alice.sessionId).toBe(bob.sessionId);
    const secret = { type: 'mesh', body: 'private Talk answer: meet at noon' };
    const encrypted = await encryptSecureSessionJson(alice.key, alice.sessionId, secret);
    expect(JSON.stringify(encrypted)).not.toContain('meet at noon');
    await expect(decryptSecureSessionJson(bob.key, bob.sessionId, encrypted)).resolves.toEqual(secret);
  });

  it('rejects a MITM key substitution and ciphertext tampering', async () => {
    const { alice, bob, aliceEndpoint } = await pair();
    const attackerOffer = await generateSecureSessionOffer();
    const attacker = await deriveSecureSession({
      conversationId: 'conversation-1',
      privateKey: attackerOffer.privateKey,
      local: { userId: 'mallory', publicKey: 'pub-mallory', ...attackerOffer.offer },
      remote: aliceEndpoint,
    });
    const encrypted = await encryptSecureSessionJson(alice.key, alice.sessionId, { answer: 'yes' });
    await expect(decryptSecureSessionJson(attacker.key, alice.sessionId, encrypted)).rejects.toThrow();
    // Flip a bit in a real ciphertext byte. Changing the last base64 character only changed the
    // padding bits on some runs (the random IV varies the length), so the bytes stayed intact and
    // decryption rightly succeeded — the test failed about once in a few full-suite runs.
    const bytes = Buffer.from(encrypted.ciphertext, 'base64url');
    bytes[Math.floor(bytes.length / 2)] ^= 0x01;
    const changed = bytes.toString('base64url');
    await expect(decryptSecureSessionJson(bob.key, bob.sessionId, { ...encrypted, ciphertext: changed })).rejects.toThrow();
  });

  it('makes a captured frame unusable in a fresh session', async () => {
    const first = await pair();
    const captured = await encryptSecureSessionJson(first.alice.key, first.alice.sessionId, { answer: 'captured' });
    const fresh = await pair();
    expect(fresh.bob.sessionId).not.toBe(first.bob.sessionId);
    await expect(decryptSecureSessionJson(fresh.bob.key, fresh.bob.sessionId, captured)).rejects.toThrow();
  });

  it('accepts Unknown peers but fails closed when a Contact key changes', () => {
    expect(pinnedIdentityAccepts(undefined, 'pub-new')).toBe(true);
    expect(pinnedIdentityAccepts('pub-pinned', 'pub-pinned')).toBe(true);
    expect(pinnedIdentityAccepts('pub-pinned', 'pub-replacement')).toBe(false);
  });
});

describe('P2P secure session transcript is the same on every runtime', () => {
  // A phone's Node has no ICU: `localeCompare` there compares code units, a browser collates.
  // The two sides then ordered the endpoints differently and derived different sessions
  // (native-app/12, release attempt 11, 2026-12-17).
  const endpoint = (publicKey: string, userId: string) => ({
    version: 1 as const, userId, publicKey, ephemeralPublicKey: `eph-${userId}`, sessionNonce: `nonce-${userId}`,
  });

  it('orders endpoints by code unit, whatever the collation', () => {
    const upper = endpoint('WLyySczDag.x', 'phone');
    const lower = endpoint('nlZUngEGTT.y', 'chrome');
    const original = String.prototype.localeCompare;
    try {
      // A collating runtime puts 'nlZ…' first; a code-unit one puts 'WLy…' first.
      String.prototype.localeCompare = function (this: string, other: string) {
        return this.toLowerCase() < other.toLowerCase() ? -1 : this.toLowerCase() > other.toLowerCase() ? 1 : 0;
      };
      const collated = [secureSessionTranscript('c', upper, lower), secureSessionTranscript('c', lower, upper)];
      String.prototype.localeCompare = function (this: string, other: string) { return this < other ? -1 : this > other ? 1 : 0; };
      const codeUnit = secureSessionTranscript('c', lower, upper);
      expect(new Set([...collated, codeUnit]).size).toBe(1);
      expect(JSON.parse(codeUnit).endpoints.map((e: { userId: string }) => e.userId)).toEqual(['phone', 'chrome']);
    } finally {
      String.prototype.localeCompare = original;
    }
  });
});
