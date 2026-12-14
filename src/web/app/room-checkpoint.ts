/** The room protocol checkpoint (capacity C and friends), with the local-debug/E2E capacity knob. */
import { chatroomCapacityTestOverride } from '../services/web-chatroom-service';
import { BASELINE_ROOM_PROTOCOL_CHECKPOINT, type RoomProtocolCheckpoint } from '../../shared/active-exchange-room';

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
