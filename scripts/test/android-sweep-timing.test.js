const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('Android sweep reports the individual duration of each parallel step', { timeout: 10_000 }, async (t) => {
  const { runParallel } = await import('../lib/parallel-steps.mjs');
  const { recordStep } = await import('../lib/android-sweep-report.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iinpublic-android-timing-'));
  const stepsFile = path.join(dir, 'steps.jsonl');
  const previousStepsFile = process.env.ANDROID_SWEEP_STEPS_FILE;
  process.env.ANDROID_SWEEP_STEPS_FILE = stepsFile;
  t.after(() => {
    if (previousStepsFile === undefined) delete process.env.ANDROID_SWEEP_STEPS_FILE;
    else process.env.ANDROID_SWEEP_STEPS_FILE = previousStepsFile;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const [slow, fast, missing] = await runParallel([
    { tag: 'slow', command: process.execPath, args: ['-e', 'setTimeout(() => {}, 1000)'] },
    { tag: 'fast', command: process.execPath, args: ['-e', 'process.exit(0)'] },
    { tag: 'missing', command: path.join(dir, 'missing-command'), args: [] },
  ]);
  assert.equal(slow.ok, true);
  assert.equal(fast.ok, true);
  assert.equal(missing.ok, false);
  assert.ok(slow.durationMs >= 1000);
  assert.ok(fast.durationMs >= 0 && fast.durationMs < slow.durationMs);
  assert.ok(missing.durationMs >= 0);

  recordStep('phones', slow.tag, slow.ok, slow.durationMs, 'parallel');
  recordStep('core', fast.tag, fast.ok, fast.durationMs);
  const [slowRow, fastRow] = fs.readFileSync(stepsFile, 'utf8').trimEnd().split('\n').map(JSON.parse);
  assert.equal(slowRow.durationMs, Math.round(slow.durationMs));
  assert.equal(fastRow.durationMs, Math.round(fast.durationMs));
  assert.equal(fastRow.seconds, Math.round(fast.durationMs / 1000));
});

test('the runner counts tests that skipped themselves, also in a coloured summary', async () => {
  const { runParallel } = await import('../lib/parallel-steps.mjs');
  const print = (text) => ['-e', `process.stdout.write(${JSON.stringify(text)})`];
  const [some, coloured, none] = await runParallel([
    { tag: 'some', command: process.execPath, args: print('  2 skipped\n  3 passed (1.0m)\n') },
    { tag: 'coloured', command: process.execPath, args: print('\u001b[33m  1 skipped\u001b[39m\n') },
    { tag: 'none', command: process.execPath, args: print('the page skipped 4 skipped\n  5 passed (1.0m)\n') },
  ]);
  assert.deepEqual([some.skipped, coloured.skipped, none.skipped], [2, 1, 0]);
});
