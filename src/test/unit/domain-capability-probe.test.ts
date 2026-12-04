import { DomainCapabilityProbe } from '../../web/services/domain-capability-probe';
import type { CoreRequester } from '../../web/services/node-core-link';

const requester = (fn: (...args: any[]) => unknown) => fn as CoreRequester;

describe('DomainCapabilityProbe', () => {
  it('retries transient failures rather than treating them as an old host', async () => {
    const core = jest.fn().mockRejectedValueOnce(new Error('bridge closed')).mockResolvedValue({
      protocolVersion: 2, features: ['domain-command-v1'],
    });
    const probe = new DomainCapabilityProbe();
    await expect(probe.supports(requester(core))).rejects.toThrow('bridge closed');
    await expect(probe.supports(requester(core))).resolves.toBe(true);
    await expect(probe.supports(requester(core))).resolves.toBe(true);
    expect(core).toHaveBeenCalledTimes(2);
  });

  it('reprobes a replacement host and recognizes an explicit legacy rejection', async () => {
    const legacy = requester(jest.fn().mockRejectedValue(new Error('Unknown core request: core.capabilities')));
    const modern = requester(jest.fn().mockResolvedValue({ protocolVersion: 2, features: ['domain-command-v1'] }));
    const probe = new DomainCapabilityProbe();
    await expect(probe.supports(legacy)).resolves.toBe(false);
    await expect(probe.supports(modern)).resolves.toBe(true);
  });

  it('shares concurrent probes and rejects malformed replies without caching them', async () => {
    const core = jest.fn().mockResolvedValueOnce({}).mockResolvedValue({ protocolVersion: 2, features: [] });
    const probe = new DomainCapabilityProbe();
    const first = probe.supports(requester(core));
    const second = probe.supports(requester(core));
    await expect(first).rejects.toThrow('Invalid core capabilities');
    await expect(second).rejects.toThrow('Invalid core capabilities');
    await expect(probe.supports(requester(core))).resolves.toBe(false);
    expect(core).toHaveBeenCalledTimes(2);
  });

  it('reprobes the same requester after host reconnection', async () => {
    const core = jest.fn().mockResolvedValueOnce({ protocolVersion: 1, features: [] })
      .mockResolvedValueOnce({ protocolVersion: 2, features: ['domain-command-v1'] });
    const probe = new DomainCapabilityProbe();
    await expect(probe.supports(requester(core))).resolves.toBe(false);
    probe.reset();
    await expect(probe.supports(requester(core))).resolves.toBe(true);
  });

  it('does not let a late old-host result overwrite the new generation', async () => {
    let finishOld!: (value: unknown) => void;
    const core = jest.fn().mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }))
      .mockResolvedValueOnce({ protocolVersion: 2, features: ['domain-command-v1'] });
    const probe = new DomainCapabilityProbe();
    const old = probe.supports(requester(core));
    probe.reset();
    await expect(probe.supports(requester(core))).resolves.toBe(true);
    finishOld({ protocolVersion: 1, features: [] });
    await expect(old).rejects.toThrow('Core host changed during capability probe');
    await expect(probe.supports(requester(core))).resolves.toBe(true);
    expect(core).toHaveBeenCalledTimes(2);
  });

  it('does not fall back on a late legacy rejection after reconnection', async () => {
    let rejectOld!: (error: Error) => void;
    const core = jest.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject; }))
      .mockResolvedValueOnce({ protocolVersion: 2, features: ['domain-command-v1'] });
    const probe = new DomainCapabilityProbe();
    const old = probe.supports(requester(core));
    probe.reset();
    await expect(probe.supports(requester(core))).resolves.toBe(true);
    rejectOld(new Error('Unknown core request: core.capabilities'));
    await expect(old).rejects.toThrow('Core host changed during capability probe');
    await expect(probe.supports(requester(core))).resolves.toBe(true);
  });
});
