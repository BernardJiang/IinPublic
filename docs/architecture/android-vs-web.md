# How Android and the web share IinPublic

Reviewed 2026-12-12. This describes the default runtime paths and their compatibility
fallbacks. See also the [unattended service plan](android-unattended-talk-design.md) and
[technical requirements](../specs/iinpublic-technical-specifications.md) §§10.4 and 31.

**The main difference is who owns the peer when the screen goes away.** In a browser,
the page owns live connections and a worker owns persistent data. In the packaged Android app,
an embedded Node.js service owns both. The WebView is a client of that service. The desktop
app uses the same embedded Node entry point with a desktop shell.

## 1. Browser

```mermaid
flowchart TB
  subgraph Browser
    subgraph Page
      UI["Shared UI and controllers"] --> Peer["PeerHost and ordinary DM transport"]
      Peer --> RTC["Browser WebRTC"]
    end
    subgraph Worker
      Core["CoreRuntime and shared command handler"] --> Graph["Device graph"]
      Graph --> Gun["Gun.js"] --> IDB[("IndexedDB")]
    end
    UI <-->|postMessage| Core
    Peer <-->|postMessage| Core
  end
  RTC <--> Other["Other peers"]
  Peer <--> Hub["Public hub"]
  Gun <-->|sharing policy| Hub
```

The page renders Talks, maps and conversations, acquires location fixes and drives the mesh,
Nearby and direct messages. The [Gun bridge](../../src/web/services/gun-bridge.ts) prefers a
SharedWorker. If unavailable, a dedicated worker coordinates storage ownership. The
[worker host](../../src/core/host/worker-host.ts) runs the core and Gun against IndexedDB.
A [Gun client](../../src/web/services/web-gun-service.ts) on the page forwards operations
and subscriptions. A failed worker startup must not silently start a competing writer.

The worker keeps database work off the UI thread. It does not guarantee a live peer after
the last page disappears. A reload can interrupt pending work. Durable journals, outbox
replay and stable message IDs let the next session recover.

## 2. Android

```mermaid
flowchart TB
  subgraph Android
    Activity["Kotlin MainActivity"] --> View["WebView with the same UI"]
    Service["Kotlin NodeForegroundService"] --> Node
    subgraph Node["Embedded Node.js"]
      API["Authenticated local API"] --> Peer["PeerHost and DmHost"]
      API --> Core["CoreRuntime and shared command handler"]
      Peer --> Core
      Peer --> RTC["WebRTC through werift"]
      Peer --> Files["Attachment content service"]
      Peer --> Background["Unattended Talk and match processing"] --> Core
      Core --> Graph["Device graph"] --> Gun["Gun.js"] --> Disk[("App-private Radisk files")]
    end
    View <-->|WebSocket or HTTP on loopback| API
  end
  RTC <--> Other["Other peers"]
  Peer <--> Hub["Public hub"]
  Gun <-->|sharing policy| Hub
```

[MainActivity](../../android/app/src/main/java/com/iinpublic/app/MainActivity.kt) starts
[NodeForegroundService](../../android/app/src/main/java/com/iinpublic/app/NodeForegroundService.kt),
waits for the local listener and loads the bundled UI from the device's loopback address.
The shell provides permissions, notifications and key custody. The service starts Node
on a native thread in the Android app process. The service can outlive the Activity.
Killing the entire process also stops Node.

The [embedded node](../../src/node-app/embedded-node.ts) reuses the server code in embedded
mode. The private device API is registered on the embedded instance. The public hub is a
separate service. The [device channel](../../src/web/services/device-channel.ts) multiplexes
UI and bulk requests over one authenticated WebSocket. HTTP fallback can reach the same node
if the channel is unavailable. The shell supplies the credential. Downloading the page alone
does not grant access to the device core.

## 3. Who owns each responsibility?

| Responsibility | Browser | Android in normal Node mode |
|---|---|---|
| Rendering, user input, map | Browser page | Same HTML, CSS and TypeScript in WebView |
| Application core and graph | Worker | Embedded Node |
| Durable Gun storage | IndexedDB | App-private filesystem |
| Peer mesh, Nearby and graph links | Page | Node |
| Ordinary direct messages and retries | Page | Node |
| WebRTC implementation | Browser API | Node adapter backed by werift |
| Content storage and transfer | Page | Node content service and DM links |
| Device API | Worker messages | Authenticated local WebSocket or HTTP |
| OS permissions and notifications | Browser APIs | Kotlin and platform APIs |
| Private daily tracks | Recording disabled | Opt-in Node sampler with GUI-supplied fixes |
| UI closed | Reopen to resume page work | Eligible work can continue while service runs |

## 4. How the same logic runs in both places

Both [worker startup](../../src/core/host/worker-host.ts) and
[Node startup](../../src/server/routes/core-routes.ts) use the same
[host factory](../../src/core/host/device-core.ts) to assemble the command handler and graph.
They share [CoreRuntime](../../src/core/core-runtime.ts), [command handler](../../src/core/core-handler.ts),
Gun graph store, device graph and [request contract](../../src/core/protocol.ts).
The host supplies the resources required by that code. This is dependency injection.

| Dependency | Worker | Node |
|---|---|---|
| Random bytes | Web Crypto | Node crypto |
| Storage usage | Browser storage estimate | Size of the data directory |
| Graph storage | IndexedDB-backed Gun | Disk-backed Gun |
| Session interface | Browser peer connection | [werift adapter](../../src/node-app/werift-webrtc.ts) |

A matching rule can take a Talk, answers and policy as inputs regardless of where those
inputs were stored. Likewise, both runtimes can use the same signature checks, message
format, duplicate rules and event schema. A change in a shared handler reaches both builds.
Native permissions, storage timing and connection lifetimes still require separate tests.

### Store ownership and erasure

The factory sets storage policy at startup. A worker can retry a cold IndexedDB read,
while the embedded node can treat a disk miss as final. Only the embedded node can
record daily tracks, and the user still has to opt in.

On Node, overlapping erase requests share one operation. The host rejects new device
commands, wakes waiting graph polls and waits for active core requests to finish.
It then retires the old handler and peer service, clears local data and builds a new
handler against the store. Existing subscribers receive a reset. A paused connection
stays paused until the next identity permits network use. If a disk operation
fails, the host reports the failure and checks the actual store on reopening.

The old WebView can still be open when Node finishes. A peer client normally restarts
after the node restarts, using its identity to sign in again. Starting erasure retires
that page's existing core and Gun clients, including queued writes and HTTP retries.
The separate erase endpoint remains available if the user needs to retry. This guard
cannot cancel operations already delivered to the node.

In browsers with Web Locks, each connected tab holds a lease. Erasure checks for other
tabs before starting and blocks new registrations during deletion. Close other tabs
and retry if prompted. Without Web Locks the advance check is unavailable. In both
cases the app waits for IndexedDB to confirm deletion. A failure or timeout leaves
the page open for retry. Erasure spans several stores and cannot roll back earlier
deletions if a later step fails.

## 5. Example — Alice sends Bob “Let's meet at 6 PM”

```text
Browser    UI → WebConversationService → DirectP2PConversationTransport
Android    UI → WebConversationService → RemoteDmTransport → local channel
             → DmHost → DirectP2PConversationTransport
```

1. The [conversation service](../../src/web/services/web-conversation-service.ts) chooses
   a local transport or a proxy. On Android, [DmHost](../../src/peer-host/dm-host.ts)
   constructs the same direct transport that the browser uses.
2. The transport prepares a message with a stable ID. It starts recording the event and
   its pending delivery in one write. Delivery can proceed while that write completes.
3. The browser uses native WebRTC. Node uses the compatible adapter. A failed direct
   delivery can fall back to the recipient's mailbox.
4. Acknowledgement or successful mailbox handoff allows outbox removal after the save.
   Mailbox handoff alone does not prove that Bob read the message.
5. A crash before removal can cause another delivery attempt. The receiver uses the source
   ID to avoid showing two copies. History reads wait for earlier saves in that conversation.

## 6. Example — a Talk arrives while the screen is off

A suspended browser page cannot reliably answer. On Android, the
[peer service](../../src/node-app/peer-host-service.ts) watches whether a window is consuming
events. After a grace period, it can apply saved filters, blocks and chatbot answers to
eligible arrivals. [Unattended Talks](../../src/peer-host/unattended-talks.ts) and
[unattended matches](../../src/peer-host/unattended-matches.ts) handle supported work.
The returning UI reconciles events and performs its remaining steps without sending a
second response. Questions requiring user input still need the user.

Background operation depends on settings, connectivity, available identity and service
lifetime. Android now reports Activity visibility to Node over the authenticated
loopback API. A background WebView poll does not claim graph events. Node keeps them
available until the next visible window, while its own unattended handlers can
process them. The Android watcher waits for changes to Node's waiting-question count
and keeps its existing alarm as a fallback. Some conversation metadata and ledger
requests still depend on the window.

On Android, the same peer host offers Broadcast On Talks to eligible newcomers while the
Activity is closed. It reads saved Talk settings from the device core and uses the current
Nearby or Place list to choose recipients. The shared exchange log applies version suppression
and send limits. The host checks eligibility again at the pair log write. A returning window
can show the offers it made. Browsers continue to run catch-up in the page peer host.

Private track sampling runs in Node, but the current
[location controller](../../src/web/app/whereabouts-tracking-controller.ts) obtains fixes
through the GUI. Screen-off tracking needs separate qualification.

## 7. Startup and compatibility

The [native link](../../src/web/services/node-core-link.ts) obtains a shell credential
and probes the local core. [DeviceGraphRuntime](../../src/web/app/device-graph-runtime.ts)
selects the core. The [app](../../src/web/app/app.ts) separately checks the peer-host
capability before choosing the [local or remote client](../../src/web/app/peer-host-events.ts).

| Configuration | Core owner | Peer owner |
|---|---|---|
| Browser | Worker | Page |
| Native with a core but no peer-host capability | Node | WebView |
| Current native default | Node | Node |

An isolated worker can read older WebView data during migration. It should never become
a second active peer. Losing a WebSocket is also different from losing the Node process.
HTTP fallback keeps the same storage owner.

## 8. Source map

- [src/shared](../../src/shared) contains common types, utilities and protocol policies.
- [src/core](../../src/core) contains domain rules, graph, commands, events and recovery.
- [src/peer-host](../../src/peer-host) contains the peer host, client and unattended behavior.
- [src/node-app](../../src/node-app) supplies Node startup, network and content adapters.
- [src/web](../../src/web) contains the UI and browser adapters. Some reusable transports
  still live here and are imported by Node.
- [src/server](../../src/server) serves the public hub and the embedded API in their respective modes.
- [android](../../android) and [platforms](../../platforms) provide native shells and packaging.

## 9. Performance and next steps

Moving processing off the UI thread can improve responsiveness and preserve connections
across window recreation. It also introduces two JavaScript heaps, serialization overhead
and more recovery paths. Measure memory and latency separately. Changing the UI framework
is independent of these decisions.

| Priority | Improvement | Evidence to collect |
|---|---|---|
| P0 | One owner per store, peer connection and retry timer | Reattach and restart with no duplicate sends or listeners |
| P0 | Bound UI reads through private, rebuildable graph indexes | Query size and latency on populated profiles, honest partial-result labels |
| P0 | Verify interrupted writes and event replay | Stable IDs, one displayed copy and drained outbox after recovery |
| P1 | Keep the shared host factory and transport adapters in sync | Run identical command scenarios against worker and Node |
| P1 | Batch UI calls and limit mirrored data | Request counts, payload sizes and heap measurements |
| P1 | Move portable code out of browser-only directories | Both builds and cross-platform communication tests |
| P2 | Keep controllers thin and evaluate native GPS acquisition | Input responsiveness, permission, battery and screen-off checks |

The intended interface lets the UI request actions such as sending a message or reading
a bounded history page. The host chooses how to execute them. A new feature should define
its shared rules, required platform capabilities and recovery behavior before adding UI.
