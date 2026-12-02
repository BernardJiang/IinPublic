import type { Talk } from '../../shared/types';
import type { BroadcastMember } from '../../core/talk-broadcast-effects';

export type TalkDeliveryInput = {
  talkId: string;
  talk: Talk;
  receivers: BroadcastMember[];
  eligibleIds?: string[];
  batched?: boolean;
};

export type TalkDeliveryPorts = {
  deliver(input: TalkDeliveryInput, onDelivered?: (count: number) => void): Promise<boolean>;
};

/**
 * Talk mesh/graph fanout, run at once.
 *
 * It was staged as a durable domain command first (c353f9b7, 2026-11-28): every delivery wrote the
 * whole frame to the device core's journal, claimed it through one device-wide claim lane and
 * acknowledged it, each a store round trip before and after the send. Two phones settling 30
 * starter tags each went from 13 s to 158 s (phone-path/15, 2026-11-29), and ids derived from the
 * Talk swallowed a second broadcast or rejected a changed frame. Fanout already recovers on its own
 * (owed graph-link entries, the failed-offer retry, OPEN-112), so it is not journaled.
 */
export class TalkDelivery {
  constructor(private readonly ports: TalkDeliveryPorts) {}

  deliver(input: TalkDeliveryInput, onDelivered?: (count: number) => void): Promise<boolean> {
    return this.ports.deliver(input, onDelivered);
  }
}
