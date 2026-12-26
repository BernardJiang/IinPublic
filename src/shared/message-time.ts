/** Another phone's clock may run this far ahead and still set the time of my answer; beyond it the clock is simply wrong. */
export const MAX_CLOCK_LEAD_MS = 10 * 60_000;

/**
 * The time a new message gets: now, but always after the messages already in its chat (BUG-9).
 * Both sides order a chat by the sender's time, and two phones' clocks were 1.4 s apart: an answer
 * typed within that time stood above the question.
 */
export function nextMessageTime(chat: Iterable<{ timestamp: Date | string }>, now = Date.now()): Date {
  let time = now;
  for (const message of chat) {
    const at = new Date(message.timestamp).getTime();
    if (at >= time && at - now <= MAX_CLOCK_LEAD_MS) time = at + 1;
  }
  return new Date(time);
}
