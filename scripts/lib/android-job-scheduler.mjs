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
  try {
    while (pending.length || running.size) {
      for (let slot = 0; slot < slots; slot++) {
        if (running.has(slot)) continue;
        const active = [...running.values()];
        const busy = new Set(active.flatMap(({ resources }) => resources));
        const available = (job, phones) => {
          const resources = [...phones, ...(job.resources || [])];
          return resources.every((resource) => !busy.has(resource) && (!reserved.has(resource) || reserved.get(resource) === job.id))
            && [...reserved].every(([phone, next]) => next !== job.id || phones.includes(phone));
        };
        const index = pending.findIndex((job) =>
          (job.after || []).every((id) => completed.has(id)) &&
          // A terminal phone job only has to wait for flexible journeys to receive their
          // assignments. The busy-device check below still waits for its own active journeys.
          (job.afterScheduled || []).every((id) => !pending.some((other) => other.id === id)) &&
          !active.some(({ job: other }) => (job.nearbyGroup && other.lan) || (job.lan && other.nearbyGroup)) &&
          // An exclusive job runs with no other phone job: a current-version phone on the same
          // Wi-Fi hands the mixed-release fixture its newer manifests before the gate checks them.
          !(active.length && (job.exclusive || active.some(({ job: other }) => other.exclusive))) &&
          !(pairsOneAtATime && job.choices.every((phones) => phones.length > 1)
            && active.some(({ phones }) => phones.length > 1)) &&
          job.choices.some((phones) => available(job, phones)));
        if (index < 0) break;
        const [job] = pending.splice(index, 1);
        const phones = job.choices.find((choice) => available(job, choice));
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
