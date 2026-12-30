const assert = require('node:assert/strict');
const test = require('node:test');
const { setImmediate: nextTurn } = require('node:timers/promises');

const scheduler = () => import('../lib/android-job-scheduler.mjs');

/** Start the jobs and finish them by hand: `started` lists [id, phones] in order. */
async function begin(jobs, options) {
  const { scheduleAndroidJobs } = await scheduler();
  const started = [];
  const finish = new Map();
  const done = scheduleAndroidJobs(jobs, (job, phones) => {
    started.push([job.id, phones]);
    return new Promise((resolve) => finish.set(job.id, resolve));
  }, options);
  await nextTurn();
  return {
    started, done,
    ids: () => started.map(([id]) => id),
    end: async (...ids) => { for (const id of ids) finish.get(id)(); await nextTurn(); },
  };
}

test('phones are released independently, group radios stay apart from LAN jobs, dependencies and shared resources wait', async () => {
  const run = await begin([
    { id: 'mixed', choices: [['a', 'b']] },
    { id: 'offline', choices: [['a', 'b', 'c']], nearbyGroup: true, lan: true },
    { id: 'online', choices: [['a', 'b', 'c', 'd']], after: ['offline'], nearbyGroup: true, lan: true },
    { id: 'pair', choices: [['a', 'b'], ['d', 'e']] },
    { id: 'lan', choices: [['e']], lan: true },
    { id: 'desktop-a', choices: [['c']], resources: ['desktop'] },
    { id: 'desktop-b', choices: [['e']], resources: ['desktop'] },
  ]);
  assert.deepEqual(run.ids(), ['mixed', 'pair', 'desktop-a']);
  assert.deepEqual(run.started[1], ['pair', ['d', 'e']]);
  await run.end('desktop-a', 'mixed');
  assert.equal(run.ids().at(-1), 'offline');
  await run.end('pair');
  assert.equal(run.ids().at(-1), 'desktop-b');
  await run.end('desktop-b');
  assert.equal(run.ids().includes('lan'), false);
  await run.end('offline');
  assert.equal(run.ids().at(-1), 'online');
  await run.end('online');
  assert.equal(run.ids().at(-1), 'lan');
  await run.end('lan');
  await run.done;
});

test('active jobs are awaited before a failure is passed on', async () => {
  const { scheduleAndroidJobs } = await scheduler();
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

test('any number of quiet jobs run at once; other pairs take turns, beside quiet ones', async () => {
  const run = await begin([
    { id: 'pair-1', choices: [['a', 'b']] },
    { id: 'pair-2', choices: [['c', 'd']] },
    { id: 'quiet-1', choices: [['c', 'd']], quiet: true },
    { id: 'quiet-2', choices: [['e', 'f']], quiet: true },
    { id: 'single', choices: [['g']] },
  ], { slots: 7, pairsOneAtATime: true });
  assert.deepEqual(run.ids(), ['pair-1', 'quiet-1', 'quiet-2', 'single']);
  await run.end('quiet-1');
  assert.equal(run.ids().includes('pair-2'), false, 'one loud pair at a time');
  await run.end('pair-1');
  assert.equal(run.ids().at(-1), 'pair-2');
  await run.end('quiet-2', 'single', 'pair-2');
  await run.done;
});

test('without pairsOneAtATime loud pairs run side by side', async () => {
  const run = await begin([{ id: 'pair-1', choices: [['a', 'b']] }, { id: 'pair-2', choices: [['c', 'd']] }]);
  assert.deepEqual(run.ids(), ['pair-1', 'pair-2']);
  await run.end('pair-1', 'pair-2');
  await run.done;
});

test('beside: "quiet singles" keeps every other pair and every loud phone away', async () => {
  const run = await begin([
    { id: 'mixed', choices: [['a', 'b']], beside: 'quiet singles' },
    { id: 'quiet-pair', choices: [['c', 'd']], quiet: true },
    { id: 'loud-single', choices: [['c']] },
    { id: 'quiet-single', choices: [['e']], quiet: true },
    { id: 'late', choices: [['e', 'f']], beside: 'quiet singles' },
  ]);
  assert.deepEqual(run.ids(), ['mixed', 'quiet-single']);
  await run.end('mixed');
  assert.deepEqual(run.ids(), ['mixed', 'quiet-single', 'quiet-pair']);
  await run.end('quiet-single');
  assert.equal(run.ids().includes('late'), false, 'it waits for a pair already running');
  await run.end('quiet-pair');
  await run.end('loud-single');
  assert.equal(run.ids().at(-1), 'late');
  await run.end('late');
  await run.done;
});

test('beside: "quiet" lets quiet pairs in, and nobody it could hear', async () => {
  const run = await begin([
    { id: 'closed-phones', choices: [['a', 'b']], beside: 'quiet' },
    { id: 'loud-single', choices: [['c']] },
    { id: 'quiet-pair', choices: [['c', 'd']], quiet: true },
  ]);
  assert.deepEqual(run.ids(), ['closed-phones', 'quiet-pair']);
  await run.end('closed-phones');
  await run.end('quiet-pair');
  assert.equal(run.ids().at(-1), 'loud-single');
  await run.end('loud-single');
  await run.done;
});

test('phones of a group stay held for the job that puts their radios back, and it takes all of them', async () => {
  const run = await begin([
    { id: 'offline', choices: [['a', 'b', 'c']], holdFor: 'online' },
    { id: 'online', choices: [['b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd']], after: ['offline'] },
    { id: 'spare-pair', choices: [['d', 'e']] },
    { id: 'other', choices: [['a']] },
  ]);
  assert.deepEqual(run.ids(), ['offline'], 'the spare pair would take the last phone the group needs');
  await run.end('offline');
  assert.deepEqual(run.started.at(-1), ['online', ['a', 'b', 'c', 'd']]);
  await run.end('online');
  assert.deepEqual(run.ids(), ['offline', 'online', 'spare-pair', 'other']);
  await run.end('spare-pair', 'other');
  await run.done;
});

test('a job may take a spare phone while another one is left for the waiting group', async () => {
  const run = await begin([
    { id: 'offline', choices: [['a', 'b', 'c']], holdFor: 'online' },
    { id: 'online', choices: [['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'e']], after: ['offline'] },
    { id: 'pair', choices: [['d', 'e']], quiet: true },
    { id: 'single', choices: [['d'], ['e']], quiet: true },
  ]);
  assert.deepEqual(run.ids(), ['offline', 'single']);
  await run.end('offline');
  assert.equal(run.ids().at(-1), 'online');
  await run.end('single', 'online');
  assert.equal(run.ids().at(-1), 'pair');
  await run.end('pair');
  await run.done;
});

test('phones without the current APK are held for the job that installs it', async () => {
  const run = await begin([
    { id: 'long', choices: [['a', 'b'], ['b', 'c']], minutes: 9, quiet: true },
    { id: 'mixed', choices: [['a', 'b']] },
  ], { held: new Map([['a', 'mixed'], ['b', 'mixed']]) });
  assert.deepEqual(run.ids(), ['mixed']);
  await run.end('mixed');
  assert.equal(run.ids().at(-1), 'long');
  await run.end('long');
  await run.done;
});

test('a phone’s last job waits until no other job could use the phone', async () => {
  const run = await begin([
    { id: 'shared', choices: [['a', 'b']] },
    { id: 'long', choices: [['b', 'c'], ['a', 'c']] },
    { id: 'finish-a', choices: [['a']], terminal: true },
    { id: 'finish-b', choices: [['b']], terminal: true },
  ]);
  assert.deepEqual(run.ids(), ['shared']);
  await run.end('shared');
  assert.deepEqual(run.started.slice(1), [['long', ['b', 'c']], ['finish-a', ['a']]]);
  await run.end('finish-a', 'long');
  assert.equal(run.ids().at(-1), 'finish-b');
  await run.end('finish-b');
  await run.done;
});

test('a job takes the phones the waiting jobs need least', async () => {
  const run = await begin([
    { id: 'flexible', choices: [['a', 'b'], ['a', 'c'], ['c', 'd']], quiet: true, minutes: 2 },
    { id: 'only-ab', choices: [['a', 'b']], quiet: true, minutes: 3 },
  ]);
  assert.deepEqual(run.started, [['flexible', ['c', 'd']], ['only-ab', ['a', 'b']]]);
  await run.end('flexible', 'only-ab');
  await run.done;
});

test('a job waits for its `ready` promise, also when nothing else runs', async () => {
  let open;
  const run = await begin([
    { id: 'core', choices: [['a']], ready: new Promise((resolve) => { open = resolve; }) },
    { id: 'other', choices: [['a']] },
  ]);
  assert.deepEqual(run.ids(), ['other']);
  await run.end('other');
  assert.deepEqual(run.ids(), ['other']);
  open(false); // the job itself looks at the result
  await nextTurn();
  assert.deepEqual(run.ids(), ['other', 'core']);
  await run.end('core');
  await run.done;
});

test('jobs that can never start end the schedule with their names', async () => {
  const { scheduleAndroidJobs } = await scheduler();
  await assert.rejects(scheduleAndroidJobs([{ id: 'lost', choices: [['a']], after: ['nobody'] }], async () => {}), /cannot be satisfied: lost/);
});

test('the order: jobs that take turns first, then the most work, each phone’s last job at the end', async () => {
  const { orderAndroidJobs } = await scheduler();
  const order = orderAndroidJobs([
    { id: 'finish', choices: [['a']], terminal: true, minutes: 9 },
    { id: 'short', choices: [['a']], quiet: true, minutes: 1 },
    { id: 'turn-1', choices: [['a', 'b']], minutes: 1 },
    { id: 'long', choices: [['a', 'b']], quiet: true, minutes: 4 },
    { id: 'turn-2', choices: [['a', 'b']], minutes: 5 },
    { id: 'loud-single', choices: [['a']], minutes: 3 },
  ]);
  assert.deepEqual(order.map(({ id }) => id), ['turn-1', 'turn-2', 'long', 'loud-single', 'short', 'finish']);
});

test('the plan uses the same rules and the expected minutes', async () => {
  const { planAndroidJobs } = await scheduler();
  const plan = await planAndroidJobs([
    { id: 'pair-1', choices: [['a', 'b']], minutes: 3 },
    { id: 'pair-2', choices: [['c', 'd']], minutes: 2 },
    { id: 'quiet', choices: [['c', 'd']], minutes: 4, quiet: true, ready: new Promise(() => {}) },
  ], { pairsOneAtATime: true });
  assert.deepEqual(plan.timeline.map(({ id, start, end }) => [id, start, end]), [['pair-1', 0, 3], ['quiet', 0, 4], ['pair-2', 4, 6]]);
  assert.equal(plan.minutes, 6);
});

test('the search finds a shorter order than the rule of thumb, the same one every time, and loses no job', async () => {
  const { improveAndroidOrder, orderAndroidJobs, planAndroidJobs } = await scheduler();
  const jobs = orderAndroidJobs([
    { id: 'three', choices: [['a', 'b', 'c']], minutes: 3, quiet: true },
    { id: 'long', choices: [['c']], minutes: 5, quiet: true },
    { id: 'pair', choices: [['a', 'b']], minutes: 4, quiet: true },
    { id: 'short-1', choices: [['a']], minutes: 1, quiet: true },
    { id: 'short-2', choices: [['b']], minutes: 1, quiet: true },
  ]);
  const before = (await planAndroidJobs(jobs)).minutes;
  const better = await improveAndroidOrder(jobs, {}, { tries: 200 });
  assert.ok((await planAndroidJobs(better)).minutes <= before);
  assert.equal((await planAndroidJobs(better)).minutes, 8);
  assert.deepEqual(better.map(({ id }) => id).sort(), jobs.map(({ id }) => id).sort());
  assert.deepEqual((await improveAndroidOrder(jobs, {}, { tries: 200 })).map(({ id }) => id), better.map(({ id }) => id));
});

test('the search never picks an order in which jobs wait for each other for ever', async () => {
  const { improveAndroidOrder, planAndroidJobs } = await scheduler();
  // The offline group first: its phones wait for a fourth, and "install" may not take the last two that could be it.
  const jobs = [
    { id: 'install', choices: [['d', 'e']], minutes: 5 },
    { id: 'offline', choices: [['a', 'b', 'c']], minutes: 1, nearbyGroup: true, holdFor: 'online' },
    { id: 'online', choices: [['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'e']], minutes: 1, nearbyGroup: true, after: ['offline'] },
  ];
  const options = { held: new Map([['d', 'install'], ['e', 'install']]) };
  await assert.rejects(planAndroidJobs([jobs[1], jobs[0], jobs[2]], { ...options, pairsOneAtATime: true }), /cannot be satisfied/);
  const best = await improveAndroidOrder(jobs, { ...options, pairsOneAtATime: true }, { tries: 100 });
  const place = (id) => best.findIndex((job) => job.id === id);
  assert.ok(place('install') < place('offline'));
  assert.equal((await planAndroidJobs(best, { ...options, pairsOneAtATime: true })).minutes, 7);
});
