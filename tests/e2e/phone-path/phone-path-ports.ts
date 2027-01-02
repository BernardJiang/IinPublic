/** Moves the whole suite, so two checkouts on one machine can run it side by side. */
const OFFSET = Number(process.env.E2E_PHONE_PATH_PORT_OFFSET) || 0;

/** Ports for the phone-path suite, outside the root suite's 3001+N / 8080+N bands. */
export const PHONE_PATH_PORTS = {
  hub: 18180 + OFFSET,
  phoneA: 18188 + OFFSET,
  phoneB: 18189 + OFFSET,
} as const;

/**
 * Ports for phone nodes a spec starts itself (a phone restarted on the same data; a phone whose
 * hub is unreachable). Nothing listens on `deadHub`.
 */
export const PHONE_PATH_SPEC_PORTS = {
  restartPhone: 18190 + OFFSET,
  offlinePhone: 18191 + OFFSET,
  deadHub: 18199 + OFFSET,
  /** Accepts connections and never answers: a hung network, not a refused one. */
  hungHub: 18198 + OFFSET,
  hungHubPhone: 18192 + OFFSET,
  /** phone-path/12: a phone whose stored chain is tampered while it is stopped. */
  chainPhone: 18193 + OFFSET,
  /** phone-path/16: a phone that is stopped while a message is sent to it. */
  offlineChatPhone: 18194 + OFFSET,
  /** phone-path/18: a phone restarted right after a burst of messages. */
  burstPhone: 18195 + OFFSET,
  /** phone-path/19: the third phone of the Nearby ring. */
  ringPhone: 18196 + OFFSET,
  /** phone-path/21: a leased domain intent survives an embedded-node restart. */
  domainRecoveryPhone: 18197 + OFFSET,
  /** phone-path/23: the second phone of one person (link, handoff, unlink while it is off). */
  linkPhone: 18197 + OFFSET,
  /** phone-path/26: a sender whose node is killed right after a burst, and its stopped receiver. */
  crashSenderPhone: 18186 + OFFSET,
  crashReceiverPhone: 18185 + OFFSET,
  /** phone-path/27: a phone node restarted after it answered with no window open. */
  unattendedRestartPhone: 18184 + OFFSET,
  /** phone-path/29: a phone node restarted with no window takes a DM from its mailbox. */
  mailboxReceivePhone: 18183 + OFFSET,
  /** phone-path/32: a receiver whose node is killed while a file is arriving. */
  fileReceiverPhone: 18182 + OFFSET,
  /** phone-path/34: a phone whose link signals are held back on their way to the hub. */
  lateLinkPhone: 18181 + OFFSET,
  /** phone-path/39: the phone that moves to another install. */
  movingPhone: 18179 + OFFSET,
  /** phone-path/40: a phone that writes a message while it has no network. */
  tunnelPhone: 18178 + OFFSET,
  /** phone-path/45: a phone that dies while others are near it. */
  leavingPhone: 18177 + OFFSET,
  /** phone-path/46: a phone whose app is too old for the others. */
  oldAppPhone: 18176 + OFFSET,
  /** phone-path/49: a phone whose owner a stranger publishes other keys for. */
  ownKeysPhone: 18175 + OFFSET,
  /** phone-path/50: a phone that lies still with its app closed. */
  idlePhone: 18174 + OFFSET,
  /** phone-path/52: a phone whose clock is off. */
  wrongClockPhone: 18173 + OFFSET,
  /** phone-path/53: a phone with no storage space left. */
  fullPhone: 18172 + OFFSET,
} as const;

export type PhonePathOrigin = keyof typeof PHONE_PATH_PORTS;

export function phonePathURL(origin: PhonePathOrigin): string {
  return `http://127.0.0.1:${PHONE_PATH_PORTS[origin]}`;
}
