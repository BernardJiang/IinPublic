import type { MailboxDeliveryTransport } from '../../core/mailbox-delivery';
import type { CoreRequester } from './node-core-link';
import { DurableMailboxTransport } from './durable-mailbox-transport';
import { DurableTalkDelivery, type TalkDeliveryInput } from './durable-talk-delivery';
import { DurableNearbyActions, type NearbyAction } from './durable-nearby-actions';

export function createDurableDeliveryAdapters<SenderKey>(ports: {
  core(): CoreRequester | null;
  mailbox(): MailboxDeliveryTransport<SenderKey>;
  talk(input: TalkDeliveryInput, onDelivered?: (count: number) => void): Promise<boolean>;
  resumeNearby(action: NearbyAction, identityKey?: string): Promise<unknown> | void;
  log(message: string, error: unknown): void;
}): { mailbox: DurableMailboxTransport<SenderKey>; talks: DurableTalkDelivery; nearby: DurableNearbyActions } {
  return {
    mailbox: new DurableMailboxTransport({
      core: ports.core,
      transport: ports.mailbox,
      onError: ports.log,
    }),
    talks: new DurableTalkDelivery({
      core: ports.core,
      deliver: ports.talk,
      onError: ports.log,
    }),
    nearby: new DurableNearbyActions({
      core: ports.core,
      resume: ports.resumeNearby,
      onError: ports.log,
    }),
  };
}
