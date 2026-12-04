import type { CoreRequester } from './node-core-link';

/** Cache only a definitive response for each host; transient bridge failures must be retried. */
export class DomainCapabilityProbe {
  constructor(private readonly feature = 'domain-command-v1') {}

  private responses = new WeakMap<CoreRequester, Promise<boolean>>();
  private generation = 0;

  reset(): void {
    this.generation += 1;
    this.responses = new WeakMap<CoreRequester, Promise<boolean>>();
  }

  supports(core: CoreRequester): Promise<boolean> {
    const cached = this.responses.get(core);
    if (cached) return cached;
    const generation = this.generation;
    const probe = core({ name: 'core.capabilities' }).then((result) => {
      if (!result || !Array.isArray(result.features)) throw new Error('Invalid core capabilities response');
      return result.features.includes(this.feature);
    }).catch((error: unknown) => {
      // Older core handlers explicitly reject this request; disconnection and timeouts are not
      // evidence of an old host and must not silently bypass the journal.
      if (/^unknown (?:core )?request(?::\s*core\.capabilities)?$/i.test(String((error as Error)?.message || error).trim())) {
        return false;
      }
      throw error;
    }).then((supported) => {
      // A stale unsupported reply must not make its original caller bypass the new host's journal.
      if (this.generation !== generation) throw new Error('Core host changed during capability probe');
      return supported;
    }).catch((error: unknown) => {
      if (this.responses.get(core) === probe) this.responses.delete(core);
      throw error;
    });
    this.responses.set(core, probe);
    return probe;
  }
}
