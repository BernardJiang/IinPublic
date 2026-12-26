/** The room protocol checkpoint (capacity C and friends), with the local-debug/E2E capacity knob. */
import { chatroomCapacityTestOverride } from '../services/web-chatroom-service';
import { BASELINE_ROOM_PROTOCOL_CHECKPOINT, DEFAULT_ROOM_NEIGHBOR_LIMIT, type ActiveExchangeRoom, type RoomProtocolCheckpoint } from '../../shared/active-exchange-room';
import { NEARBY_V3_ROOM_ID } from '../../shared/nearby-rooms';

/**
 * The room protocol baseline. Outside production a local-debug/E2E capacity (`?e2e_capacity=`)
 * replaces the baseline capacity so a full Nearby list or Place can be exercised with a few users;
 * production always uses the bundled manifest's capacity.
 */
export function baselineRoomCheckpoint(): RoomProtocolCheckpoint {
  const capacity = chatroomCapacityTestOverride();
  return capacity === null
    ? BASELINE_ROOM_PROTOCOL_CHECKPOINT
    : { ...BASELINE_ROOM_PROTOCOL_CHECKPOINT, chatroomCapacity: capacity };
}

/**
 * The checkpoint actually used for rooms. An activated bundled manifest supplies its own capacity
 * (498) and would silently replace the local-debug/E2E capacity, so a test capacity is re-applied
 * on top. `chatroomCapacityTestOverride()` is always null in production.
 */
export function manifestRoomCheckpoint(controller: { roomCheckpoint(baseline: RoomProtocolCheckpoint): RoomProtocolCheckpoint }): RoomProtocolCheckpoint {
  const checkpoint = controller.roomCheckpoint(baselineRoomCheckpoint());
  const capacity = chatroomCapacityTestOverride();
  return capacity === null ? checkpoint : { ...checkpoint, chatroomCapacity: capacity };
}

/** Nearby as a room, for a node that takes me there while no window is open. */
export function nearbyExchangeRoom(checkpoint: RoomProtocolCheckpoint): ActiveExchangeRoom {
  return {
    version: 1, roomId: NEARBY_V3_ROOM_ID, ...checkpoint, enteredAt: '', transitionId: '',
    neighborLimit: DEFAULT_ROOM_NEIGHBOR_LIMIT, exchangeState: 'active',
  };
}
