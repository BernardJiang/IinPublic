import type { MailboxDeliveryTransport } from '../../core/mailbox-delivery';
import type { CoreRequester } from './node-core-link';
import { DurableMailboxTransport } from './durable-mailbox-transport';
import { DurableTalkDelivery, type TalkDeliveryInput } from './durable-talk-delivery';
import type { TalkDeliveryOutcome } from './talk-transport-runtime';
import type { TalkOfferReport } from '../../core/talk-broadcast-effects';

export function createDurableDeliveryAdapters<SenderKey>(ports: {
  core(): CoreRequester | null;
  mailbox(): MailboxDeliveryTransport<SenderKey>;
  talk(input: TalkDeliveryInput, onDelivered?: (count: number, report?: TalkOfferReport) => void): Promise<boolean | TalkDeliveryOutcome>;
  log(message: string, error: unknown): void;
}): {
  mailbox: DurableMailboxTransport<SenderKey>;
  talks: DurableTalkDelivery;
  resetCapabilities(nearby: { resetCapability(): void }): void;
  recover(nearby: { drain(): Promise<number> }): void;
} {
  const mailbox = new DurableMailboxTransport({ core: ports.core, transport: ports.mailbox, onError: ports.log });
  const talks = new DurableTalkDelivery({ core: ports.core, deliver: ports.talk, onError: ports.log });
  return {
    mailbox, talks,
    resetCapabilities: (nearby) => { mailbox.resetCapability(); talks.resetCapability(); nearby.resetCapability(); },
    recover: (nearby) => {
      void mailbox.drain().catch(() => undefined);
      void talks.drain().catch(() => undefined);
      void nearby.drain().catch(() => undefined);
    },
  };
}
