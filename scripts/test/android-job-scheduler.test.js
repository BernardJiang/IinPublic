const assert = require('node:assert/strict');
const test = require('node:test');
const { setImmediate: nextTurn } = require('node:timers/promises');

test('Android scheduler releases phones independently, isolates group radios and honors dependencies', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const jobs = [
    { id: 'mixed', choices: [['a', 'b']] },
    { id: 'offline', choices: [['a', 'b', 'c']], nearbyGroup: true, lan: true },
    { id: 'online', choices: [['a', 'b', 'c', 'd']], after: ['offline'], nearbyGroup: true, lan: true },
    { id: 'isolated', choices: [['a', 'b'], ['d', 'e']] },
    { id: 'lan', choices: [['e']], lan: true },
    { id: 'desktop-a', choices: [['c']], resources: ['desktop'] },
    { id: 'desktop-b', choices: [['e']], resources: ['desktop'] },
  ];
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs(jobs, (job, phones, slot) => {
    started.push({ id: job.id, phones, slot });
    return new Promise((resolve) => finish.set(job.id, resolve));
  });
  await nextTurn();
  assert.deepEqual(started.map(({ id }) => id), ['mixed', 'isolated', 'desktop-a']);
  assert.deepEqual(started[1].phones, ['d', 'e']);
  finish.get('desktop-a')();
  finish.get('mixed')();
  await nextTurn();
  assert.equal(started.at(-1).id, 'offline');
  finish.get('isolated')();
  await nextTurn();
  assert.equal(started.at(-1).id, 'desktop-b');
  finish.get('desktop-b')();
  await nextTurn();
  assert.equal(finish.has('lan'), false);
  finish.get('offline')();
  await nextTurn();
  assert.equal(started.at(-1).id, 'online');
  finish.get('online')();
  await nextTurn();
  assert.equal(started.at(-1).id, 'lan');
  finish.get('lan')();
  await run;
});

test('Android scheduler awaits active jobs before propagating a restoration failure', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  let release;
  let drained = false;
  const run = scheduleAndroidJobs([
    { id: 'mixed', choices: [['a']] },
    { id: 'other', choices: [['b']] },
    { id: 'current', choices: [['a']] },
  ], (job) => {
    assert.notEqual(job.id, 'current');
    if (job.id === 'mixed') throw new Error('restore failed');
    return new Promise((resolve) => { release = resolve; });
  });
  const rejected = assert.rejects(run, /restore failed/).then(() => { drained = true; });
  await nextTurn();
  assert.equal(drained, false);
  release();
  await rejected;
  assert.equal(drained, true);
});

test('offline group phones stay reserved for the online radio reset while spare phones can run', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs([
    { id: 'offline', choices: [['a', 'b', 'c']], holdFor: 'online' },
    { id: 'online', choices: [['a', 'b', 'c', 'd']], after: ['offline'] },
    { id: 'spare-pair', choices: [['d', 'e']] },
    { id: 'other', choices: [['a']] },
  ], (job) => {
    started.push(job.id);
    return new Promise((resolve) => finish.set(job.id, resolve));
  });
  await nextTurn();
  assert.deepEqual(started, ['offline', 'spare-pair']);
  finish.get('offline')();
  await nextTurn();
  assert.deepEqual(started, ['offline', 'spare-pair']);
  finish.get('spare-pair')();
  await nextTurn();
  assert.equal(started.at(-1), 'online');
  finish.get('online')();
  await nextTurn();
  assert.equal(started.at(-1), 'other');
  finish.get('other')();
  await run;
});

test('a phone can finalize while other independent journeys continue', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const jobs = [
    { id: 'shared', choices: [['a', 'b']] },
    { id: 'long', choices: [['b', 'c'], ['a', 'c']] },
    { id: 'finish-a', choices: [['a']], afterScheduled: ['shared', 'long'] },
    { id: 'finish-b', choices: [['b']], afterScheduled: ['shared', 'long'] },
  ];
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs(jobs, (job) => {
    started.push(job.id);
    return new Promise((resolve) => finish.set(job.id, resolve));
  });
  await nextTurn();
  assert.deepEqual(started, ['shared']);
  finish.get('shared')();
  await nextTurn();
  assert.deepEqual(started, ['shared', 'long', 'finish-a']);
  finish.get('finish-a')();
  await nextTurn();
  assert.equal(finish.has('finish-b'), false);
  finish.get('long')();
  await nextTurn();
  assert.equal(started.at(-1), 'finish-b');
  finish.get('finish-b')();
  await run;
});

test('the online group must include every phone held by the preceding offline group', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const assignments = [];
  await scheduleAndroidJobs([
    { id: 'offline', choices: [['a', 'b', 'c']], holdFor: 'online' },
    { id: 'online', choices: [['b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd']], after: ['offline'] },
  ], async (job, phones) => { assignments.push([job.id, phones]); });
  assert.deepEqual(assignments, [['offline', ['a', 'b', 'c']], ['online', ['a', 'b', 'c', 'd']]]);
});

test('an exclusive job runs alone: nothing starts beside it, and it waits for running jobs', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const jobs = [
    { id: 'mixed', choices: [['a', 'b']], exclusive: true },
    { id: 'cellular', choices: [['c', 'd']] },
    { id: 'single', choices: [['e']] },
    { id: 'late-exclusive', choices: [['e']], exclusive: true },
  ];
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs(jobs, (job) => {
    started.push(job.id);
    return new Promise((resolve) => finish.set(job.id, resolve));
  });
  await nextTurn();
  assert.deepEqual(started, ['mixed']);
  finish.get('mixed')();
  await nextTurn();
  assert.deepEqual(started, ['mixed', 'cellular', 'single']);
  finish.get('single')();
  await nextTurn();
  assert.deepEqual(started, ['mixed', 'cellular', 'single']);
  finish.get('cellular')();
  await nextTurn();
  assert.deepEqual(started, ['mixed', 'cellular', 'single', 'late-exclusive']);
  finish.get('late-exclusive')();
  await run;
});

test('pairsOneAtATime: a multi-phone job waits for the running one; single-phone jobs fill the lanes', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const jobs = [
    { id: 'pair-a', choices: [['a', 'b']] },
    { id: 'pair-b', choices: [['c', 'd']] },
    { id: 'single', choices: [['e']] },
  ];
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs(jobs, (job) => {
    started.push(job.id);
    return new Promise((resolve) => finish.set(job.id, resolve));
  }, { pairsOneAtATime: true });
  await nextTurn();
  assert.deepEqual(started, ['pair-a', 'single']);
  finish.get('pair-a')();
  await nextTurn();
  assert.deepEqual(started, ['pair-a', 'single', 'pair-b']);
  finish.get('single')();
  finish.get('pair-b')();
  await run;
});

test('serial pairs finalize spare phones early without taking a required role or reusing a finalized phone', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const jobs = [
    { id: 'pair-a', choices: [['a', 'b']] },
    { id: 'pair-b', choices: [['c', 'd'], ['a', 'c']], after: ['pair-a'] },
    { id: 'finish-d', choices: [['d']], terminal: true, afterScheduled: ['pair-b'] },
    { id: 'finish-c', choices: [['c']], terminal: true, afterScheduled: ['pair-b'] },
  ];
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs(jobs, (job, phones) => {
    started.push([job.id, phones]);
    return new Promise((resolve) => finish.set(job.id, resolve));
  }, { pairsOneAtATime: true });
  await nextTurn();
  assert.deepEqual(started, [['pair-a', ['a', 'b']], ['finish-d', ['d']]]);
  finish.get('finish-d')();
  finish.get('pair-a')();
  await nextTurn();
  assert.deepEqual(started.at(-1), ['pair-b', ['a', 'c']]);
  assert.equal(finish.has('finish-c'), false);
  finish.get('pair-b')();
  await nextTurn();
  assert.deepEqual(started.at(-1), ['finish-c', ['c']]);
  finish.get('finish-c')();
  await run;
});

test('early finalization retains the fourth phone required by an active offline group', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs([
    { id: 'offline', choices: [['a', 'b', 'c']], holdFor: 'online' },
    { id: 'online', choices: [['a', 'b', 'c', 'd'], ['b', 'c', 'e', 'f']], after: ['offline'] },
    { id: 'finish-d', choices: [['d']], terminal: true, afterScheduled: ['online'] },
    { id: 'finish-e', choices: [['e']], terminal: true, afterScheduled: ['online'] },
  ], (job, phones) => {
    started.push([job.id, phones]);
    return new Promise((resolve) => finish.set(job.id, resolve));
  }, { pairsOneAtATime: true });
  await nextTurn();
  assert.deepEqual(started, [['offline', ['a', 'b', 'c']], ['finish-e', ['e']]]);
  finish.get('finish-e')();
  finish.get('offline')();
  await nextTurn();
  assert.deepEqual(started.at(-1), ['online', ['a', 'b', 'c', 'd']]);
  finish.get('online')();
  await nextTurn();
  assert.deepEqual(started.at(-1), ['finish-d', ['d']]);
  finish.get('finish-d')();
  await run;
});

test('conservative pair scheduling overlaps only qualified isolated and companion pairs', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs([
    { id: 'companion', choices: [['a', 'b']], overlapIsolatedPair: true, lan: true },
    { id: 'ordinary', choices: [['c', 'd']] },
    { id: 'place', choices: [['c', 'd']], isolatedPair: true, resources: ['place-cell'] },
    { id: 'other-place', choices: [['a', 'b']], isolatedPair: true, resources: ['place-cell'] },
    { id: 'single', choices: [['e']] },
  ], (job, phones) => {
    started.push([job.id, phones]);
    return new Promise((resolve) => finish.set(job.id, resolve));
  }, { pairsOneAtATime: true });
  await nextTurn();
  assert.deepEqual(started, [['companion', ['a', 'b']], ['place', ['c', 'd']], ['single', ['e']]]);
  finish.get('companion')();
  await nextTurn();
  assert.equal(finish.has('other-place'), false);
  assert.equal(finish.has('ordinary'), false);
  finish.get('place')();
  await nextTurn();
  assert.deepEqual(started.at(-1), ['ordinary', ['c', 'd']]);
  finish.get('ordinary')();
  finish.get('single')();
  await nextTurn();
  assert.deepEqual(started.at(-1), ['other-place', ['a', 'b']]);
  finish.get('other-place')();
  await run;
});

test('conservative isolated overlap preserves nearby group and exclusive exclusions', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs([
    { id: 'place', choices: [['c', 'd']], isolatedPair: true },
    { id: 'nearby', choices: [['a', 'b']], nearbyGroup: true, lan: true, overlapIsolatedPair: true },
    { id: 'exclusive', choices: [['a', 'b']], exclusive: true, overlapIsolatedPair: true },
  ], (job) => {
    started.push(job.id);
    return new Promise((resolve) => finish.set(job.id, resolve));
  }, { pairsOneAtATime: true });
  await nextTurn();
  assert.deepEqual(started, ['place']);
  finish.get('place')();
  await nextTurn();
  assert.deepEqual(started, ['place', 'nearby']);
  finish.get('nearby')();
  await nextTurn();
  assert.deepEqual(started, ['place', 'nearby', 'exclusive']);
  finish.get('exclusive')();
  await run;
});

test('early finalization retains a disjoint eligible pairing until isolated work is assigned', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs([
    { id: 'previous', choices: [['a', 'b']] },
    { id: 'companion', choices: [['a', 'b']], after: ['previous'], overlapIsolatedPair: true },
    { id: 'place', choices: [['b', 'c'], ['c', 'd'], ['d', 'e']], after: ['previous'], isolatedPair: true },
    { id: 'finish-e', choices: [['e']], terminal: true, afterScheduled: ['place'] },
    { id: 'finish-d', choices: [['d']], terminal: true, afterScheduled: ['place'] },
  ], (job, phones) => {
    started.push([job.id, phones]);
    return new Promise((resolve) => finish.set(job.id, resolve));
  }, { pairsOneAtATime: true });
  await nextTurn();
  assert.deepEqual(started, [['previous', ['a', 'b']], ['finish-e', ['e']]]);
  // Retiring D would still leave Place individually feasible on B/C, but destroy its
  // only disjoint assignment alongside the companion on A/B.
  finish.get('finish-e')();
  finish.get('previous')();
  await nextTurn();
  assert.deepEqual(started.slice(-2), [['companion', ['a', 'b']], ['place', ['c', 'd']]]);
  finish.get('companion')();
  finish.get('place')();
  await nextTurn();
  assert.deepEqual(started.at(-1), ['finish-d', ['d']]);
  finish.get('finish-d')();
  await run;
});

test('isolated overlap picks the compatible assignment when the first eligible pair would block it', async () => {
  const { scheduleAndroidJobs } = await import('../lib/android-job-scheduler.mjs');
  const started = [];
  const finish = new Map();
  const run = scheduleAndroidJobs([
    { id: 'companion', choices: [['a', 'b'], ['a', 'c']], overlapIsolatedPair: true },
    { id: 'place', choices: [['b', 'd']], isolatedPair: true },
  ], (job, phones) => {
    started.push([job.id, phones]);
    return new Promise((resolve) => finish.set(job.id, resolve));
  }, { pairsOneAtATime: true });
  await nextTurn();
  assert.deepEqual(started, [['companion', ['a', 'c']], ['place', ['b', 'd']]]);
  finish.get('companion')();
  finish.get('place')();
  await run;
});
