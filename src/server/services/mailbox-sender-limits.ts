/**
 * How much of the mailbox one network address may use, so that nobody can fill a person's mailbox for everybody else,
 * or push others' waiting messages out of the hub. In memory only, with the time each message stays; an address is
 * never stored with a message or shown to anybody.
 */
export const MAILBOX_PER_SENDER_ADDRESS = 100;
export const MAILBOX_TOTAL_PER_SENDER_ADDRESS = 2_000;

export class MailboxSenderLimits {
  private readonly waiting = new Map<string, { address: string; recipientId: string; until: number }>();

  constructor(private readonly perMailbox = MAILBOX_PER_SENDER_ADDRESS, private readonly total = MAILBOX_TOTAL_PER_SENDER_ADDRESS) {}

  /** Null address: this computer itself, or no address to go by. The same message again is no new one. */
  allows(address: string | null, recipientId: string, envelopeId: string, now = Date.now()): boolean {
    if (!address || this.waiting.has(`${recipientId}\n${envelopeId}`)) return true;
    let here = 0;
    let all = 0;
    for (const [key, entry] of this.waiting) {
      if (entry.until <= now) { this.waiting.delete(key); continue; }
      if (entry.address !== address) continue;
      all += 1;
      if (entry.recipientId === recipientId) here += 1;
    }
    return here < this.perMailbox && all < this.total;
  }

  add(address: string | null, recipientId: string, envelopeId: string, until: number): void {
    if (address) this.waiting.set(`${recipientId}\n${envelopeId}`, { address, recipientId, until });
  }

  remove(recipientId: string, envelopeId: string): void {
    this.waiting.delete(`${recipientId}\n${envelopeId}`);
  }
}
