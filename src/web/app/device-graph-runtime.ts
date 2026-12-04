import { BATCH_MAX_ITEMS } from '../../core/device-graph/sync/batch-limits';
import type { CoreChangeSource } from '../../core/core-runtime';
import { migrateWorkerCoreToNode, type CoreRequester, type NativeNode } from '../services/node-core-link';
import { OfferBatcher } from '../services/offer-batcher';
import type { DeviceGraphHostFacade } from './device-graph-host-facade';
import { DurableRecoveryRuntime } from './durable-recovery-runtime';

type WorkerBridge = CoreChangeSource & { core(request: Parameters<CoreRequester>[0]): ReturnType<CoreRequester> };

export type DeviceGraphConnection = {
  core: CoreRequester | null;
  changes: CoreChangeSource | null;
  offerBatcher: OfferBatcher | null;
  manyOfferBatcher: OfferBatcher | null;
  host: 'app-node' | 'web-worker' | 'none';
};

/** Owns device-core host arbitration, migration, replay, and core request batching. */
export class DeviceGraphRuntime {
  private readonly recovery: DurableRecoveryRuntime;
  constructor(
    private readonly facade: DeviceGraphHostFacade,
    private readonly ports: { drainDurableWork(): void; onHostConnected?(): void; log(message: string, error?: unknown): void },
  ) { this.recovery = new DurableRecoveryRuntime({ recover: ports.drainDurableWork }); }

  stop(): void { this.recovery.stop(); }

  connect(workerBridge: WorkerBridge | null, nativeNode: NativeNode | null): DeviceGraphConnection {
    const worker: CoreRequester | null = workerBridge ? (request) => workerBridge.core(request) : null;
    const node = nativeNode?.core ?? null;
    if (node && worker) {
      void migrateWorkerCoreToNode(worker, node).then((result) => {
        if (result.migrated) this.ports.log(`[core] moved to the app's node: ${result.records} record(s) copied from the WebView`);
      }).catch((error) => {
        this.ports.log('[core] copying the WebView core to the node failed (retried next start)', error);
      });
    }
    const changes = node ? nativeNode?.changes ?? null : workerBridge;
    const core = node ?? worker;
    this.facade.connect(core, changes);
    this.ports.onHostConnected?.();
    if (core) this.recovery.start(); else this.recovery.stop();
    const host = node ? 'app-node' : worker ? 'web-worker' : 'none';
    this.ports.log(`[core] device core host: ${host}`);
    return {
      core,
      changes,
      offerBatcher: node ? new OfferBatcher({ request: node, maxPerRequest: 20 }) : null,
      manyOfferBatcher: core ? new OfferBatcher({ request: core, maxPerRequest: BATCH_MAX_ITEMS }) : null,
      host,
    };
  }
}
