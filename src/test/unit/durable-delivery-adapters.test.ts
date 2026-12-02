import { createDurableDeliveryAdapters } from '../../web/services/durable-delivery-adapters';

it('recovers each durable adapter independently and resets capabilities on reconnect', async () => {
  const adapters = createDurableDeliveryAdapters({
    core: () => null,
    mailbox: () => ({ encryptForRecipient: async () => '', postEnvelope: async () => ({ stored: true }) }),
    talk: async () => true,
    log: jest.fn(),
  });
  const mailbox = jest.spyOn(adapters.mailbox, 'drain').mockRejectedValue(new Error('unavailable'));
  const talks = jest.spyOn(adapters.talks, 'drain').mockResolvedValue(0);
  const nearby = { drain: jest.fn().mockResolvedValue(0), resetCapability: jest.fn() };
  const resetMailbox = jest.spyOn(adapters.mailbox, 'resetCapability');
  const resetTalks = jest.spyOn(adapters.talks, 'resetCapability');
  adapters.resetCapabilities(nearby);
  adapters.recover(nearby);
  await Promise.resolve();
  expect(resetMailbox).toHaveBeenCalledTimes(1);
  expect(resetTalks).toHaveBeenCalledTimes(1);
  expect(nearby.resetCapability).toHaveBeenCalledTimes(1);
  expect(mailbox).toHaveBeenCalledTimes(1);
  expect(talks).toHaveBeenCalledTimes(1);
  expect(nearby.drain).toHaveBeenCalledTimes(1);
});

it('reprobes a replaced host even when its requester keeps the same identity', async () => {
  const { DeviceGraphHostFacade } = await import('../../web/app/device-graph-host-facade');
  const { createCoreHandler } = await import('../../core/core-handler');
  const { memoryGraphStore } = await import('../../core/graph-store');
  const handle = createCoreHandler(memoryGraphStore());
  let modern = false;
  const core = jest.fn(async (request: any) => {
    if (!modern) throw new Error('unknown request');
    return handle(request);
  });
  let listener: ((change: any) => void) | undefined;
  const nearby = { resetCapability: jest.fn() };
  const facade = new DeviceGraphHostFacade({
    applyTabSnapshot: jest.fn(), onHostReset: () => adapters.resetCapabilities(nearby),
  });
  const adapters = createDurableDeliveryAdapters({
    core: () => facade.current(),
    mailbox: () => ({ encryptForRecipient: async () => '', postEnvelope: async () => ({ stored: true }) }),
    talk: async () => true, log: jest.fn(),
  });
  facade.connect(core as any, { onCoreChange: (next) => { listener = next; return () => { listener = undefined; }; } });
  const input = { talkId: 'id', talk: { id: 'id', title: 'test', type: 'survey', questions: [] }, receivers: [] } as any;
  await adapters.talks.deliver(input);
  expect(core.mock.calls.some(([request]) => request.name === 'domain.execute')).toBe(false);
  modern = true;
  listener?.({ revision: 0, targets: [], reset: true });
  await adapters.talks.deliver(input);
  expect(core.mock.calls.some(([request]) => request.name === 'domain.execute')).toBe(true);
  expect(nearby.resetCapability).toHaveBeenCalledTimes(1);
});
