/** Internal evidence, not a claim that every later delivery stage has completed. */
export type DeliveryObservation =
  | { state: 'journaled' }
  | { state: 'mailbox-stored' }
  | { state: 'peer-acknowledged'; durability: 'arrival-only' }
  | { state: 'retry-scheduled' }
  | { state: 'terminal-failure' }
  | { state: 'unknown' };
