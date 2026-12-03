# Peer concurrency analysis

This note describes the concurrency limits in the code reviewed on 2026-12-02. The limits apply to different kinds of work; they should not be interpreted as a single supported number of simultaneous users.

## How concurrency works

The Android WebView and embedded Node.js device core have separate JavaScript runtimes and event loops. Each event loop executes one JavaScript callback at a time, but asynchronous operations can be in flight while it handles other work. WebRTC and other native components can also execute work on native threads, which Android may schedule on different CPU cores. See [device core architecture](device-core-architecture.md).

For example, when Alice creates a Talk, the app can start the journal and delivery work concurrently. Bob may only need the new Talk, while Carol needs older Talks too. Bob's network transfer can be in flight while the app prepares or handles Carol's messages. Separate per-peer graph logs preserve the ordering needed for each peer. Starting asynchronous operations together does not guarantee that their JavaScript runs simultaneously or that either recipient receives data first.

## Current limits

| Scope | Current limit | Meaning |
| --- | --- | --- |
| Nearby broadcast loop | Starts at **4**, adapts up to **16** by default | Bounds the pending recipients selected for the broadcast loop. Successful delivery increases the limit; connection failures reduce it. Pinned and warm links are considered separately, so this is not a total connection cap. |
| Personal-mode mesh neighbors | **256** candidates | The reconciliation code selects at most 256 direct-neighbor candidates. This is an implementation ceiling, not a measured capacity promise. |
| Incoming Nearby requests | **8** by default | Bounds certain incoming knock requests and concurrent gossip requests. It is not a universal limit on all open peer connections. |
| Nearby list | **498** by default | Default number of people retained in the Nearby list, not the number simultaneously connected. |
| Graph offers within one batch | **3** concurrently | Limits concurrent offer operations in a batch. An offer is not the same as a connection or necessarily one recipient. |
| Non-personal explicit mesh | **64** neighbors | Separate neighbor-selection ceiling for the non-personal mesh path. |

The broadcast and some Nearby limits are configurable. See [peer mesh service](../../src/core/peer-mesh-service.ts), [Nearby configuration](../../src/shared/nearby-v3-config.ts), and [graph offer handling](../../src/core/core-handler.ts).

If Alice has 100 nearby people with pending delivery, the broadcast loop initially selects up to four. As delivery succeeds, the limit can increase toward 16 and other recipients can get a turn. Actual delivery depends on connectivity and the other devices being available; the queue and retry behavior do not guarantee immediate delivery to everyone.

## Practical capacity

The practical number of reliable simultaneous connections may be lower than the implementation ceilings. CPU-heavy JavaScript can delay other callbacks on the same event loop; networking, memory, battery, device performance, and Android's background lifecycle also matter. `Promise.all()` can overlap asynchronous operations but does not itself create one CPU thread per operation.

These code limits are not evidence that a phone can reliably sustain a particular number of peers. A larger real-device load test is needed to establish throughput, latency, reliability, and resource use at different peer counts.
