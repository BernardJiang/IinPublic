import { DurableRecoveryRuntime } from '../../web/app/durable-recovery-runtime';
import { DurableMailboxTransport } from '../../web/services/durable-mailbox-transport';
import { createCoreHandler } from '../../core/core-handler';
import { memoryGraphStore } from '../../core/graph-store';
import type { CoreRequester } from '../../web/services/node-core-link';

describe('DurableRecoveryRuntime', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('runs on connect, retries only when active, and stops cleanly', () => {
    let active = true;
    const recover = jest.fn();
    const runtime = new DurableRecoveryRuntime({ recover, active: () => active, intervalMs: 1000 });
    runtime.start();
    runtime.start();
    expect(recover).toHaveBeenCalledTimes(2);
    jest.advanceTimersByTime(1000);
    expect(recover).toHaveBeenCalledTimes(3);
    active = false;
    jest.advanceTimersByTime(3000);
    expect(recover).toHaveBeenCalledTimes(3);
    active = true;
    jest.advanceTimersByTime(1000);
    expect(recover).toHaveBeenCalledTimes(4);
    runtime.stop();
    jest.advanceTimersByTime(2000);
    expect(recover).toHaveBeenCalledTimes(4);
  });

  it('retries a failed journaled mailbox post on the next active tick', async () => {
    jest.setSystemTime(1_000);
    const handle = createCoreHandler(memoryGraphStore());
    const core: CoreRequester = (request) => handle(request);
    const raw = {
      encryptForRecipient: jest.fn(),
      postEnvelope: jest.fn().mockResolvedValueOnce({ stored: false, error: 'offline' }).mockResolvedValue({ stored: true }),
    };
    const mailbox = new DurableMailboxTransport({ core: () => core, transport: () => raw, now: Date.now });
    const runtime = new DurableRecoveryRuntime({ recover: () => { void mailbox.drain(); }, active: () => true, intervalMs: 1000 });
    try {
      runtime.start();
      await mailbox.drain();
      await expect(mailbox.postEnvelope({ id: 'test', recipientId: 'peer', ciphertext: 'encrypted' }))
        .resolves.toEqual({ stored: false, error: 'offline' });
      await jest.advanceTimersByTimeAsync(1000);
      await mailbox.drain();
      expect(raw.postEnvelope).toHaveBeenCalledTimes(2);
    } finally { runtime.stop(); }
  });
});
