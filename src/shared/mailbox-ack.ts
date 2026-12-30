/**
 * Who may take an envelope out of a mailbox. Only the two people of a message can derive its shared secret, so the
 * sender puts a lock on the envelope (`ack` in the ciphertext wrapper) and the receiver shows the proof that opens it.
 * The hub compares hashes: it learns neither the secret nor who the receiver is, and needs no key or account for it.
 */
import { portableSha256Hex } from './portable-sha256';

const HASH = /^[0-9a-f]{64}$/;

/** What only sender and receiver can compute for this one ciphertext. */
export function mailboxAckProof(secret: string, ct: string): string {
  return portableSha256Hex(`iinpublic-mailbox-ack-v1\n${secret}\n${ct}`);
}

export function mailboxAckLock(proof: string): string {
  return portableSha256Hex(proof);
}

/** The lock of a stored envelope; null for one from an app before 1.0.514, which put none on. */
export function mailboxAckLockOf(ciphertext: string): string | null {
  try {
    const lock = (JSON.parse(ciphertext) as { ack?: unknown } | null)?.ack;
    return typeof lock === 'string' && HASH.test(lock) ? lock : null;
  } catch {
    return null;
  }
}

export function opensMailboxAck(lock: string, proof: unknown): boolean {
  return typeof proof === 'string' && HASH.test(proof) && mailboxAckLock(proof) === lock;
}
