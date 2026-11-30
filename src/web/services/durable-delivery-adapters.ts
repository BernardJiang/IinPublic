import type { MailboxDeliveryTransport } from '../../core/mailbox-delivery';
import type { CoreRequester } from './node-core-link';
import { DurableMailboxTransport } from './durable-mailbox-transport';
import { TalkDelivery, type TalkDeliveryInput } from './talk-delivery';

export function createDurableDeliveryAdapters<SenderKey>(ports: {
  core(): CoreRequester | null;
  mailbox(): MailboxDeliveryTransport<SenderKey>;
  talk(input: TalkDeliveryInput, onDelivered?: (count: number) => void): Promise<boolean>;
  log(message: string, error: unknown): void;
}): { mailbox: DurableMailboxTransport<SenderKey>; talks: TalkDelivery } {
  return {
    mailbox: new DurableMailboxTransport({
      core: ports.core,
      transport: ports.mailbox,
      onError: ports.log,
    }),
    // Not journaled: see talk-delivery.ts.
    talks: new TalkDelivery({ deliver: ports.talk }),
  };
}
