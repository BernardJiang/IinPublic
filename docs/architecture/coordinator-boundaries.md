# Coordinator responsibilities and targeted extraction

Inventory: 2026-11-29. `src/web/app/app.ts` is the composition root (8,451 lines after this
slice), and the budget test prevents it growing past that size. Line count alone is not a reason
to extract code; each new boundary should own a cohesive lifecycle and address an observed risk.

| Responsibility | Current ownership | Follow-up decision |
| --- | --- | --- |
| Host selection, worker-to-node migration, host attachment | `DeviceGraphRuntime` and `DeviceGraphHostFacade`; `app.ts` supplies ports | Preserve host-generation reset, live-view invalidation and fallback tests. |
| Durable recovery | `DurableRecoveryRuntime` owns the active-page timer; `durable-delivery-adapters.ts` owns the three drain/reset calls; `app.ts` supplies lifecycle wiring | Extraction removes duplicated foreground/connection drain wiring and gives timer setup and teardown one owner. Measure long-run cost before treating the cadence as a battery result. |
| Talk planning and transport | `TalkBroadcastEffects`, `DurableTalkDelivery`, `TalkTransportRuntime`; UI and graph ports in `app.ts` | Continue to test eligibility, changed command inputs, retries and mixed-version/duplicate behavior rather than moving policy back into the page. |
| Mailbox and conversations | Core mailbox delivery/drain and conversation-projection effects; page owns SEA, HTTP, rendering and handler adapters | Verify endpoint acceptance separately from local journal acceptance and peer receipt. Future extraction needs evidence from call sites and lifecycle tests. |
| Identity, profile and TechSupport | Startup/session and TechSupport runtimes plus feature registrars; identity and key design remains separate | Do not merge custody or legacy sharing semantics into recovery refactors. |
| Nearby, rooms and lifecycle | Nearby lifecycle/connectivity runtimes, room-session effects and app-lifecycle runtime; page supplies platform ports | Qualify identity readiness, background/foreground transitions and replay on both hosts. |
| Location, presence, sync, diagnostics and UI composition | Substantial wiring and some policy still remain in `app.ts` | Inventory failures and lifecycle overlap before choosing another extraction; no blanket rewrite is proposed. |

The recovery runtime starts when a host is connected, uses at most one interval per page, skips
periodic work while the page is hidden, and stops when explicitly disconnected, on unload and on
explicit app cleanup.
Foreground lifecycle recovery remains a separate immediate trigger. Each durable adapter has its
own single-flight drain, so overlapping triggers do not run duplicate drains within that adapter.
Stopping the timer does not cancel a drain already in flight. Recovery remains page-adapter work:
a closed or suspended page does not execute external effects.

Verification for this slice: `durable-recovery-runtime.test.ts`, `device-graph-runtime.test.ts`,
`durable-delivery-adapters.test.ts`, the composition-root budget and dependency-direction tests,
and the worker/node restart journeys. See the architecture TODO for physical, full-suite and
long-duration performance gates that remain open.
