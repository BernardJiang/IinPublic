// A job owns every named phone and any extra resources (e.g. the desktop app)
// until its subprocess, including Playwright teardown, has finished.
// pairsOneAtATime: a job on two or more phones never runs beside another such job. Pairs on one
// Wi-Fi collided in ever new ways when parallel (release checks of 2026-12-18); single-phone jobs
// still fill the free lanes.
export async function scheduleAndroidJobs(jobs, run, { slots = 5, pairsOneAtATime = false } = {}) {
  const pending = [...jobs];
  const running = new Map();
  const completed = new Set();
  const reserved = new Map();
  const retired = new Set();
  try {
    while (pending.length || running.size) {
      for (let slot = 0; slot < slots; slot++) {
        if (running.has(slot)) continue;
        const active = [...running.values()];
        const busy = new Set(active.flatMap(({ resources }) => resources));
        const available = (job, phones) => {
          const resources = [...phones, ...(job.resources || [])];
          return (job.terminal || phones.every((phone) => !retired.has(phone)))
            && resources.every((resource) => !busy.has(resource) && (!reserved.has(resource) || reserved.get(resource) === job.id))
            && [...reserved].every(([phone, next]) => next !== job.id || phones.includes(phone));
        };
        const assignedDependencies = (job) => (job.afterScheduled || []).every((id) => !pending.some((other) => other.id === id));
        const mayFinalizeEarly = (job, phones) => {
          if (!pairsOneAtATime || !job.terminal || phones.length !== 1) return false;
          const unavailable = new Set([...retired, ...phones]);
          const futureReservations = new Map(reserved);
          for (const entry of active) {
            if (entry.job.holdFor) for (const phone of entry.phones) futureReservations.set(phone, entry.job.holdFor);
          }
          // A serial multi-phone lane needs only one feasible assignment for each remaining
          // journey. Retire a spare phone when the remaining pool can still satisfy every job,
          // including the exact radio-restoration group that a running job will reserve.
          return pending.every((other) => other === job || other.terminal || other.choices.some((choice) =>
            choice.every((phone) => !unavailable.has(phone))
            && [...futureReservations].every(([phone, next]) => next !== other.id || choice.includes(phone))));
        };
        const eligibleChoice = (job) => job.choices.find((phones) => available(job, phones)
          && (assignedDependencies(job) || mayFinalizeEarly(job, phones)));
        const index = pending.findIndex((job) =>
          (job.after || []).every((id) => completed.has(id)) &&
          !active.some(({ job: other }) => (job.nearbyGroup && other.lan) || (job.lan && other.nearbyGroup)) &&
          // An exclusive job runs with no other phone job: a current-version phone on the same
          // Wi-Fi hands the mixed-release fixture its newer manifests before the gate checks them.
          !(active.length && (job.exclusive || active.some(({ job: other }) => other.exclusive))) &&
          !(pairsOneAtATime && job.choices.every((phones) => phones.length > 1)
            && active.some(({ phones }) => phones.length > 1)) &&
          eligibleChoice(job));
        if (index < 0) break;
        const [job] = pending.splice(index, 1);
        const phones = eligibleChoice(job);
        if (job.terminal) for (const phone of phones) retired.add(phone);
        const resources = [...phones, ...(job.resources || [])];
        const promise = Promise.resolve().then(() => run(job, phones, slot)).then(() => ({ slot, id: job.id }));
        running.set(slot, { job, phones, resources, promise });
      }
      if (!running.size) throw new Error(`Android job dependencies cannot be satisfied: ${pending.map((job) => job.id).join(', ')}`);
      const { slot, id } = await Promise.race([...running.values()].map(({ promise }) => promise));
      const finished = running.get(slot);
      running.delete(slot);
      completed.add(id);
      // Keep phones with a Wi-Fi Direct group reserved for the online gate that restores
      // their ordinary LAN. Spare phones are still available to independent work.
      for (const [phone, next] of reserved) if (next === id) reserved.delete(phone);
      if (finished.job.holdFor) {
        for (const phone of finished.phones) reserved.set(phone, finished.job.holdFor);
      }
    }
  } finally {
    await Promise.allSettled([...running.values()].map(({ promise }) => promise));
  }
}
