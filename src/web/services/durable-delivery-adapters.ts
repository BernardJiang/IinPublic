import type { MailboxDeliveryTransport } from '../../core/mailbox-delivery';
import type { CoreRequester } from './node-core-link';
import { DurableMailboxTransport } from './durable-mailbox-transport';
import { TalkDelivery, type TalkDeliveryInput } from './talk-delivery';
import type { TalkDeliveryOutcome } from './talk-transport-runtime';

export function createDurableDeliveryAdapters<SenderKey>(ports: {
  core(): CoreRequester | null;
  mailbox(): MailboxDeliveryTransport<SenderKey>;
  talk(input: TalkDeliveryInput, onDelivered?: (count: number) => void): Promise<boolean | TalkDeliveryOutcome>;
  log(message: string, error: unknown): void;
}): {
  mailbox: DurableMailboxTransport<SenderKey>;
  talks: TalkDelivery;
  resetCapabilities(nearby?: unknown): void;
  recover(nearby: { drain(): Promise<number> }): void;
} {
  const mailbox = new DurableMailboxTransport({ core: ports.core, transport: ports.mailbox, onError: ports.log });
  const talks = new TalkDelivery({ deliver: async (input, progress) => { const result = await ports.talk(input, progress); return result === true || result === 'offered'; } });
  return {
    mailbox, talks,
    resetCapabilities: () => { mailbox.resetCapability(); },
    recover: (nearby) => {
      void mailbox.drain().catch(() => undefined);
      void nearby.drain().catch(() => undefined);
    },
  };
}
