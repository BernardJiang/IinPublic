import { createDurableDeliveryAdapters } from '../../web/services/durable-delivery-adapters';

it('recovers mailbox and Nearby independently and resets the mailbox capability', async () => {
  const adapters = createDurableDeliveryAdapters({
    core: () => null,
    mailbox: () => ({ encryptForRecipient: async () => '', postEnvelope: async () => ({ stored: true }) }),
    talk: async () => true, log: jest.fn(),
  });
  const mailbox = jest.spyOn(adapters.mailbox, 'drain').mockRejectedValue(new Error('unavailable'));
  const nearby = { drain: jest.fn().mockResolvedValue(0) };
  const reset = jest.spyOn(adapters.mailbox, 'resetCapability');
  adapters.resetCapabilities(nearby);
  adapters.recover(nearby);
  await Promise.resolve();
  expect(reset).toHaveBeenCalledTimes(1);
  expect(mailbox).toHaveBeenCalledTimes(1);
  expect(nearby.drain).toHaveBeenCalledTimes(1);
});
