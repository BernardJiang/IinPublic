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
