/**
 * The broadcast's target selection with this GUI's lookups (OPEN-91 P4): the rules live in the
 * device core (`src/core/broadcast-selection.ts`).
 */
import * as core from '../../core/broadcast-selection';
import type { BroadcastDeliverySelectionDeps } from '../../core/broadcast-selection';
import { talkOwedToPeer } from '../services/exchange-state';
import { getBroadcastableTalkIds } from './broadcast-audience-preview';
import { readMyTalks } from './my-talks-storage';

export type { BroadcastDeliverySelectionDeps } from '../../core/broadcast-selection';

const defaultDeps: BroadcastDeliverySelectionDeps = {
  // Asked per person and Talk: never a copy of all my Talks (BUG-63).
  getMyTalks: readMyTalks,
  getBroadcastableTalkIds,
  owedTo: talkOwedToPeer,
};

export function isBroadcastUnsentForReceiver(receiverId: string, talkId: string, deps: BroadcastDeliverySelectionDeps = defaultDeps): boolean {
  return core.isBroadcastUnsentForReceiver(receiverId, talkId, deps);
}

export function getUnsentBroadcastTalkIds(receiverIds: string[], deps: BroadcastDeliverySelectionDeps = defaultDeps): string[] {
  return core.getUnsentBroadcastTalkIds(receiverIds, deps);
}

export function getUnsentBroadcastTalkIdsForReceiver(receiverId: string, deps: BroadcastDeliverySelectionDeps = defaultDeps): string[] {
  return core.getUnsentBroadcastTalkIdsForReceiver(receiverId, deps);
}

export function getUnsentBroadcastTalkReceiverIds(talkIds: string[], receiverIds: string[], deps: BroadcastDeliverySelectionDeps = defaultDeps): Record<string, string[]> {
  return core.getUnsentBroadcastTalkReceiverIds(talkIds, receiverIds, deps);
}
