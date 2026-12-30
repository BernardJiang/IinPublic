/**
 * What waits on the hub for somebody. A test is not the mailbox's owner and cannot look into it
 * (src/shared/mailbox-look.ts); a test hub, which keeps nothing, has this page for it.
 */
export type WaitingEnvelope = { id: string; ciphertext: string };

export async function hubMailbox(hub: string, recipientId: string): Promise<WaitingEnvelope[]> {
  const response = await fetch(`${hub}/api/mailbox-diagnostics/${encodeURIComponent(recipientId)}`, { cache: 'no-store' });
  if (!response.ok) throw new Error(`mailbox diagnostics: ${response.status} (not a hub with E2E_GUN_MEMORY_ONLY=1?)`);
  return ((await response.json()) as { envelopes: WaitingEnvelope[] }).envelopes;
}

/** The hub's answer to somebody who asks for a mailbox without being its owner. */
export async function strangerLooks(hub: string, recipientId: string): Promise<number> {
  return (await fetch(`${hub}/api/mailbox/${encodeURIComponent(recipientId)}?proves=1`, { cache: 'no-store' })).status;
}
