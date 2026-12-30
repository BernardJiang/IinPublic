// Which phone jobs run at the same time, and on which phones.
//
// A job:
//   id, choices      the phone sets it can run on, in order of preference
//   minutes          about how long it takes: long jobs first, and the phones other jobs need least
//   quiet            its phones have their own hub and no LAN or Bluetooth discovery, so no phone of
//                    another job can meet them: any number of quiet jobs may run at once
//   beside           what may run beside it: 'quiet' (nobody it could hear) or 'quiet singles' (also no
//                    second pair of phones). Without it: every quiet job, and single-phone jobs
//   nearbyGroup/lan  a Nearby group and a job that talks over the LAN never run together
//   resources        names only one job at a time may hold (the desktop app, the test Place's cell)
//   after            ids that must have finished; `ready` a promise that must have settled
//   holdFor          keeps its phones for that later job
//   terminal         the phone's last job: starts when no job that could use the phone is waiting

/** May these two assignments ({ job, phones }) run at the same time? */
export function mayRunTogether(first, second, { pairsOneAtATime = false } = {}) {
  if (first.phones.some((phone) => second.phones.includes(phone))) return false;
  if ((first.job.resources || []).some((resource) => (second.job.resources || []).includes(resource))) return false;
  const accepts = (one, other) => !one.job.beside
    || (other.job.quiet && (one.job.beside !== 'quiet singles' || other.phones.length === 1));
  if (!accepts(first, second) || !accepts(second, first)) return false;
  if (first.job.quiet || second.job.quiet) return true;
  if ((first.job.nearbyGroup && second.job.lan) || (second.job.nearbyGroup && first.job.lan)) return false;
  return !pairsOneAtATime || first.phones.length < 2 || second.phones.length < 2;
}

const groupSize = (job) => job.choices[0].length;
const minutesOf = (job) => job.minutes ?? 1;

/**
 * The order in which jobs are tried whenever a phone comes free: first the ones which must run one
 * after another (they decide how long the sweep takes), then the ones with the most work.
 */
export function orderAndroidJobs(jobs) {
  const inTurn = (job) => !job.quiet && !job.terminal && groupSize(job) > 1;
  const work = (job) => (job.terminal ? 0 : minutesOf(job) * groupSize(job));
  return [...jobs.filter(inTurn), ...jobs.filter((job) => !inTurn(job)).sort((a, b) => work(b) - work(a))];
}

/**
 * Run every job once. A job owns its phones and resources until its process, including Playwright's
 * teardown, has finished. `held` maps a phone to the id of the only job that may use it first.
 */
export async function scheduleAndroidJobs(jobs, run, { slots = 5, pairsOneAtATime = false, held = new Map() } = {}) {
  const pending = [...jobs];
  const running = new Map();
  const completed = new Set();
  const reserved = new Map(held);
  const groups = new Map(); // id of a group job → the phones that are, or will be, held for it
  const unready = new Map(jobs.filter((job) => job.ready).map((job) => [job.id,
    Promise.resolve(job.ready).catch(() => undefined).then(() => { unready.delete(job.id); return {}; })]));

  const mayStart = (job, phones) => phones.every((phone) => !reserved.has(phone) || reserved.get(phone) === job.id)
    // The job a group of phones is held for takes all of them: it puts their radios back.
    && [...reserved].every(([phone, next]) => next !== job.id || phones.includes(phone))
    && [...running.values()].every((entry) => mayRunTogether({ job, phones }, entry, { pairsOneAtATime }))
    && leavesGroupComplete(job, phones);

  /**
   * Phones held for a larger group stand idle until it is complete: do not take the last free phone it needs.
   * (Three phones waited 2½ minutes for a fourth.)
   */
  const leavesGroupComplete = (job, phones) => {
    const active = [...running.values()];
    return [...groups].every(([id, members]) => {
      const group = pending.find((other) => other.id === id);
      if (!group || group === job) return true;
      const busy = new Set(active.flatMap((entry) => entry.phones));
      const open = group.choices.filter((choice) => members.every((phone) => choice.includes(phone))
        && choice.every((phone) => members.includes(phone) || !busy.has(phone)));
      return !open.length || open.some((choice) => !choice.some((phone) => phones.includes(phone)));
    });
  };

  /** The free phones that the waiting jobs need least; the order of `choices` decides between equals. */
  const choose = (job) => {
    const free = job.choices.filter((phones) => mayStart(job, phones));
    if (free.length < 2) return free[0];
    const need = new Map();
    for (const other of pending) {
      if (other === job || other.terminal) continue;
      for (const phones of other.choices) {
        for (const phone of phones) need.set(phone, (need.get(phone) || 0) + minutesOf(other) / other.choices.length);
      }
    }
    const cost = (phones) => {
      const needs = phones.map((phone) => need.get(phone) || 0);
      return Math.max(...needs) + needs.reduce((sum, value) => sum + value, 0) / needs.length;
    };
    return free.map((phones) => ({ phones, cost: cost(phones) })).reduce((best, next) => (next.cost < best.cost - 1e-6 ? next : best)).phones;
  };

  try {
    while (pending.length || running.size) {
      for (let slot = 0; slot < slots; slot++) {
        if (running.has(slot)) continue;
        const index = pending.findIndex((job) => !unready.has(job.id)
          && (job.after || []).every((id) => completed.has(id))
          && (!job.terminal || !pending.some((other) => !other.terminal && other.choices.some((phones) => phones.some((phone) => job.choices[0].includes(phone)))))
          && choose(job));
        if (index < 0) break;
        const job = pending[index];
        const phones = choose(job);
        pending.splice(index, 1);
        groups.delete(job.id);
        if (job.holdFor) groups.set(job.holdFor, phones);
        const promise = Promise.resolve().then(() => run(job, phones, slot)).then(() => ({ slot }));
        running.set(slot, { job, phones, promise });
      }
      if (!running.size && !unready.size) throw new Error(`Android job dependencies cannot be satisfied: ${pending.map((job) => job.id).join(', ')}`);
      const { slot } = await Promise.race([...[...running.values()].map(({ promise }) => promise), ...unready.values()]);
      if (slot === undefined) continue; // a job became ready
      const { job, phones } = running.get(slot);
      running.delete(slot);
      completed.add(job.id);
      for (const [phone, next] of reserved) if (next === job.id) reserved.delete(phone);
      if (job.holdFor) for (const phone of phones) reserved.set(phone, job.holdFor);
    }
  } finally {
    await Promise.allSettled([...running.values()].map(({ promise }) => promise));
  }
}

/** What the same scheduler would do if every job took exactly its `minutes`; needs no phones and no time. */
export async function planAndroidJobs(jobs, options = {}) {
  const timeline = [];
  const waiting = [];
  let now = 0;
  let settled = false;
  const planned = jobs.map(({ ready: _ready, ...job }) => job);
  const done = scheduleAndroidJobs(planned, (job, phones) => new Promise((resolve) => {
    const entry = { id: job.id, phones, start: now, end: now + minutesOf(job) };
    timeline.push(entry);
    waiting.push({ entry, resolve });
  }), options).finally(() => { settled = true; });
  done.catch(() => undefined);
  while (!settled) {
    await new Promise((resolve) => { setImmediate(resolve); });
    if (settled || !waiting.length) continue;
    waiting.sort((a, b) => a.entry.end - b.entry.end);
    const { entry, resolve } = waiting.shift();
    now = entry.end;
    resolve();
  }
  await done;
  return { minutes: Math.max(0, ...timeline.map((entry) => entry.end)), timeline };
}

/** Small repeatable random numbers (mulberry32), so that the same phones get the same order. */
function repeatableRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A better order than the rule of thumb of `orderAndroidJobs`: move one job at a time and keep the move when the
 * planned sweep gets no longer. No job takes exactly its minutes, so an order counts as good only when it is good
 * on average over a few plans with times up to 15 % off.
 */
export async function improveAndroidOrder(jobs, options = {}, { tries = 600, seed = 1, variants = 3 } = {}) {
  if (jobs.length < 3) return jobs;
  const random = repeatableRandom(seed);
  const times = Array.from({ length: variants }, (_, variant) =>
    new Map(jobs.map((job) => [job.id, minutesOf(job) * (variant ? 0.85 + random() * 0.3 : 1)])));
  const length = async (order) => {
    let sum = 0;
    for (const minutes of times) {
      // In some orders jobs wait for each other's phones for ever: never one of those.
      sum += await planAndroidJobs(order.map((job) => ({ ...job, minutes: minutes.get(job.id) })), options).then((plan) => plan.minutes, () => Infinity);
    }
    return sum / times.length;
  };
  let best = jobs;
  let bestLength = await length(best);
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const order = [...best];
    const [job] = order.splice(Math.floor(random() * order.length), 1);
    order.splice(Math.floor(random() * (order.length + 1)), 0, job);
    const next = await length(order);
    if (next <= bestLength) [best, bestLength] = [order, next];
  }
  return best;
}
