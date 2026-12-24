/** @jest-environment jsdom */

import {
  markStartupPhase,
  startupMetricsSnapshot,
} from '../../web/performance/startup-metrics';

describe('startup metrics', () => {
  beforeEach(() => {
    delete window.__iinpublicStartupMetrics;
    delete window.iinpublicNative;
    window.history.replaceState({}, '', '/');
  });

  it('records each browser-relative phase once', () => {
    markStartupPhase('bundleExecuted');
    const first = startupMetricsSnapshot().phases.bundleExecuted;
    markStartupPhase('bundleExecuted');

    expect(first).toEqual(expect.any(Number));
    expect(startupMetricsSnapshot().phases.bundleExecuted).toBe(first);
  });

  it('tells the Android shell once the first screen is drawn', async () => {
    const firstScreenShown = jest.fn();
    (window as any).IinPublicNearby = { firstScreenShown };
    markStartupPhase('bundleExecuted');
    markStartupPhase('firstUsableNavigation');
    expect(firstScreenShown).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(firstScreenShown).toHaveBeenCalledTimes(1);
    delete (window as any).IinPublicNearby;
  });

  it('reads browser-host launch milestones from the URL', () => {
    window.history.replaceState(
      {},
      '',
      '/?perf_process_launch_ms=1000&perf_node_health_ready_ms=1400',
    );

    expect(startupMetricsSnapshot().host).toEqual({
      processLaunchEpochMs: 1000,
      nodeHealthReadyEpochMs: 1400,
    });
  });

  it('prefers Electron preload milestones over URL fallbacks', () => {
    window.history.replaceState({}, '', '/?perf_process_launch_ms=1000');
    window.iinpublicNative = {
      startup: { processLaunchEpochMs: 2000, nodeHealthReadyEpochMs: 2400 },
    };

    expect(startupMetricsSnapshot().host).toEqual({
      processLaunchEpochMs: 2000,
      nodeHealthReadyEpochMs: 2400,
    });
  });
});
