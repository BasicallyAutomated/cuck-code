# Threads, data flow and state

What runs on which thread, how a request and a stream travel from the page to the backend and back, and where each kind of state lives. Overview: [Architecture](README.md).

## Threads

```text
 ┌──────────────────────────── main thread (UI) ────────────────────────────┐
 │ React · router · TanStack Query · stores · hast→React conversion (≤4 ms) │
 └───────┬───────────────────────────────────────────────────────┬──────────┘
   RPC (hello/ready, req/res, events)                     RPC + stream.patch / stream.final
         │                                                       │
 ┌───────▼─────────┐   DeltaPortMessage over a MessageChannel   ┌▼──────────────────┐
 │   api.worker    │ ─────────────────────────────────────────▶ │  markdown.worker  │
 │ Mock/HttpBackend│   stream.open · stream.append · stream.end │ parse · highlight │
 └─────────────────┘                                            └───────────────────┘
 ┌───────────────────────── Rust (Tauri shell, native builds only) ──────────────────────────┐
 │ hidden window → revealed by the frontend · navigation guard · opener · log · window-state │
 └───────────────────────────────────────────────────────────────────────────────────────────┘
```

| Thread              | Runs                                                                                                                                                                                               | Never runs                                                      |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **main**            | React rendering and commits, router, TanStack Query cache, stores, structured-clone deserialization, hast → React conversion in ≤ 4 ms slices (`yieldToMain`), the platform adapter                | fetch/SSE, JSON validation, markdown parsing, highlighting, zod |
| **api.worker**      | `MockBackend` (mock mode, the default) or `HttpBackend` (fetch + SSE parser + zod validation of every response and event), request log, stream pacing and cancellation                             | mock data of its own (it only imports `src/mocks`), DOM         |
| **markdown.worker** | the unified/remark/rehype pipeline, sanitizing, link/image policy, lowlight (37 grammars), per-document block state while streaming, a worker-side LRU                                             | network (every request-capable global removed; see Hardening)   |
| **Rust**            | window creation (hidden until the frontend reveals it; 3 s failsafe), native background from `brand.gen.json`, navigation/new-window guard, plugin-opener, plugin-log (content-free), window-state | app logic, network, custom commands                             |

Rules that hold for both workers:

- **Spawned from the main thread only** (no nested or shared workers, no `importScripts`). In the **desktop app**
  each is **one self-contained file** (`worker.format: 'iife'` in the `tauri` build): packaged WebView2 can hang
  silently on requests made from inside a worker. On the **web** they are ES modules, and the only code a worker
  loads on demand is api.worker's feature fragments (their fragment tables, `src/api/worker/fragments.ts`): chunks
  named `worker-chunk-*.js`, which the desktop build inlines and evaluates when first imported instead. Lint
  (`restrict/worker-single-file`; `restrict/worker-lazy-modules`: `import()` only in the fragment tables) and a Node
  test of the bundle for both builds (`tests/node/worker-bundle`) enforce it.
- **Typed RPC** (`src/workers/rpc`): `hello` → `ready` handshake, one response per request, cancel, progress pings,
  events. Both sides drop and log (dev) anything that is not a well-formed envelope for a pending request.
- **Managed lifecycle** (`src/workers/rpc/managed.ts`): a crash is a handshake timeout (10 s), a call over its
  watchdog budget, `messageerror`, the worker `error` event or a failed spawn. The worker is respawned after an
  exponential backoff (250 ms → 4 s); more than 2 respawns in 30 s (or 3 consecutive failed starts) open the
  circuit breaker and the worker is `degraded` for the rest of the session. A degraded markdown worker means
  plain-text rendering; a degraded API worker means every request fails with `unavailable`.
- **Hardening**: both workers remove every global that can issue a request by name — `XMLHttpRequest`,
  `WebSocket`, `WebSocketStream`, `WebTransport`, `EventSource`, `importScripts`, `Worker`/`SharedWorker` (a nested
  worker gets a fresh scope with `fetch`), `caches`, `FontFace`/`fonts`, and `fetch` (api.worker keeps it only for
  `HttpBackend`). api.worker does it once the backend exists and lists what it removed in its `ready` payload;
  markdown.worker before its handshake (one shared list and seal function: `src/workers/harden.ts`; both workers
  report what they sealed in their `ready` payload). This narrows the attack surface; it is **not** a network
  boundary: `import()` is syntax and still issues a request. The boundary is the CSP a worker takes from its own
  script response: the web host's headers on the web build, and in the app the shell's asset hook
  (`src-tauri/src/asset_csp.rs`), which gives worker scripts the configured policy (Tauri itself sets it on HTML
  assets only).
- **No DOM in worker code**: micromark's entity decoder (`decode-named-character-reference`) exports a DOM build
  under the `browser` condition, which workers are resolved with. `vite.config.ts` maps it to its plain build
  (the full entity table) for worker bundles, the dev pipeline and the dependency optimizer.

## Data flow

### Requests

```text
component → useQuery / useInfiniteQuery / useMutation
          → ApiClient (src/api/facade.ts, main thread)            ── RPC ──▶  api.worker handlers
          ← result (structured clone)  or  ApiRequestError(body)  ◀────────  MockBackend | HttpBackend
          → query cache → toAsyncState() → <StateView> (loading · empty · error · success)
```

- `ApiClient` (`src/api/client.ts`) is the only way UI code reaches the backend. Every method takes an optional
  `AbortSignal`; aborting rejects with code `cancelled`. Its methods are composed from one fragment per feature
  (contract, HTTP route, mock handler and mock data files, each listed once in its layer's aggregator; see
  [Composed API](../api-contract.md#composed-api-one-fragment-per-feature)), plus the core `subscribe` (realtime
  events, connection status, session changes, pushed by api.worker as `api.event`), `sendTyping` and `upload`.
- Every failure — HTTP error, network error, invalid body, aborted signal, crashed or degraded worker — becomes an
  `ApiRequestError` carrying the contract `ApiErrorBody` (`src/api/errors.ts`). The UI maps `code` to catalog copy
  (`errors.code.*`) and never renders `message`; `requestId` sits in a collapsed disclosure.
- The mock backend keeps its data in the worker's memory: nothing survives a reload or a worker respawn.
- `createInProcessApiClient` runs the same backend and handlers on the calling thread (jsdom unit tests), with the
  same structured-clone and abort semantics.

### Streams and the delta channel

Token deltas never cross the main thread. The composition root (`createWorkerServices` in `src/app/services.ts`)
creates one `MessageChannel`: `port1` goes to api.worker in its init payload, `port2` to the markdown client, which
hands it to markdown.worker with `attachDeltaPort` **after** the handshake (a port transferred to a worker that
never starts is lost; a port still held lets degraded mode show streaming text on the main thread instead).

A port dies with the worker holding it, so every respawn gets a fresh channel, one end to the new worker and the
other to the survivor:

- **markdown.worker respawned** (`requestDeltaPort`, also when its circuit opens and the main thread reads deltas):
  one end goes to the new worker (or is read on the main thread), the other to `apiHandle.attachDeltaPort`.
  api.worker's delta relay (`src/api/worker/delta-relay.ts`) then **re-opens every active stream** on it —
  `stream.open` with the text so far — and the appends continue there, so a live stream completes as if nothing
  happened.
- **api.worker respawned** (`connectDeltaPort`): one end goes into the new worker's init, the other to
  `markdown.attachDeltaPort`. The streams it was serving died with it (their `done` settles as an `error` outcome
  and the chat ends the rows with what they showed); later streams flow as usual.
- Both at once: the newest port wins. A port handed to the API client while no api.worker is ready waits and goes
  into the next generation's init instead of a fresh channel, and markdown.worker keeps reading every port it
  was given, so neither side can end up on a channel the other has dropped.

```text
main: api.sendMessage(conversationId, { clientMessageId, assistantClientMessageId, content }, { onEvent })
        │                                                    docId = assistantClientMessageId
        ▼
api.worker ── stream.event (lifecycle) ──────────────────────────────────────────▶ main  onEvent(…)
   │  message.accepted · message.created · message.completed | stopped | error
   │
   └─ DeltaPortMessage ──▶ markdown.worker ── stream.patch ≤ 1 per doc per 16 ms ─▶ main  RenderStore
        stream.open {docId, initialText}        {docId, rev, promoted[], tail, textDelta}
        stream.append {docId, seq, delta}     ── stream.final ─────────────────────▶ main
        stream.end {docId, status, content}     {docId, status, contentHash, blockCount, changed[]}
```

- **Lifecycle** events (`StreamLifecycleEvent`: everything except `message.delta`) reach `onEvent` in order; the
  handle's `done` promise settles once with the `StreamOutcome` and never rejects.
- **Deltas** go api.worker → markdown.worker keyed by `docId` (the assistant message's client id). markdown.worker
  owns the accumulated text, coalesces updates (latest wins, intermediate states are never parsed) and posts a
  patch with only the blocks that became stable since the last patch (`promoted`, each sent exactly once), the
  current unstable `tail`, and the raw `textDelta` (a plain-text mirror for copy and fallback).
- **Incremental parsing**: the text is parsed tail-only; a top-level block is final once the next one has
  certainly started. Fences stream as plain monospace line chunks (promoted every 32 lines) and are highlighted
  once when they close; lists and tables of at least 4 KB promote completed items/rows. Link and footnote
  definitions are per-document state, so a late definition re-emits only the blocks that mention it — there is no
  whole-document re-parse.
- **`stream.end`** carries the authoritative content. A `seq` gap (lost or reordered delta) makes the worker
  re-render from that content; `stream.final.changed` lists only blocks whose `(ordinal, hash)` differ from what
  the main thread already holds (normally none).
- **Main thread** converts only the promoted and tail blocks and keeps every other block's object, so memoized
  blocks bail out and only the streaming row's tail re-renders.
- **Failure paths**: a respawned worker gets a fresh channel (above); without the hooks a stream keeps what it
  showed and ends through the completed message's normal render. tests/browser/api/delta-respawn.test.tsx kills
  each real worker mid-stream. Cancel: `StreamHandle.cancel()`; a cancel that lands before
  `message.created` resolves `done` as an `error` outcome coded `cancelled`, which is the user's own stop, never
  shown as a failure (`isStopOutcome`).

### Rendering finished messages

History pages and completed messages go through `markdown.renderMessages(items)`: the worker posts one `rendered`
event per message as soon as it is ready; the main thread converts it in ≤ 4 ms slices. The **RenderCache** key is
`(row key, contentHash, PIPELINE_VERSION, catalogHash)`, so scrolling, remounts, theme and zoom changes never
re-parse. Each call has a watchdog of 250 ms + 1 ms/KB of its largest message, reset by worker progress pings; a
batch that times out is retried one message at a time so only the message that wedged the worker falls back to
plain text. After the parse deadline, plain-text rows are upgraded to markdown only while off-screen, so a visible
row never reflows.

The pipeline (`src/workers/markdown/pipeline.ts`): remark-parse + remark-gfm → remark-rehype (raw HTML kept only to
be turned into text) → rehype-sanitize with one allowlist (`schema.ts`) → link/image policy (absolute http(s) and
reduced mailto links only; images never load automatically) → lowlight with `hljs-*` scopes mapped to `syn-*`
classes → per-message id namespacing. On the main thread `convert.ts` re-applies the allowlist before
`hast-util-to-jsx-runtime`, whose components map is typed `Record<AllowedTag, …>`: a tag added to the schema
without a renderer is a compile error.

## State model

| State                    | Owner                                                                       | Notes                                                                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Server data              | TanStack Query (`createQueryClient` in `src/app/services.ts`)               | Defaults: `staleTime` 60 s, one retry and only for errors the contract marks `retryable`, never while a `?mock=` scenario is active, no refetch on focus or reconnect. Features may override |
| Paged collections        | `useInfiniteQuery` over `CursorPage<T>` (`CollectionPage` in the shell)     | Workspace, Files and People; "Load more" follows `prevCursor` towards older items                                                                                                            |
| Settings                 | one query + one mutation (`src/features/settings/use-settings.ts`)          | The cache holds only what the server said; pending PATCHes are overlaid in the UI (`useMutationState`), run one at a time in submission order, so a failed PATCH needs no rollback           |
| Async → UI               | `toAsyncState()` → `StateView`                                              | Every fetchable section renders loading, empty, error (with retry) and populated; page headings stay outside StateView                                                                       |
| Rendered markdown        | `RenderStore` + RenderCache (`src/app/markdown/renderStore.ts`)             | Per-key subscriptions (`useSyncExternalStore`); immutable snapshots that keep unchanged block objects; LRU with a hast-node budget; mounted and streaming entries are pinned                 |
| Layout class             | `LayoutController` (`src/lib/layout.ts`) via `useLayoutClass()`             | `compact` / `medium` / `expanded` from the brand breakpoints scaled by the root text size; also on `html[data-layout]` (theme-boot sets it before first paint)                               |
| Shell                    | `useShellController` (`src/app/shell/shell-state.ts`)                       | Registered sidebar, column visibility (persisted), drawer open state, focus rescue                                                                                                           |
| Theme, zoom              | `ThemeController`, `ZoomController` (`src/theme/`)                          | Device-local, not part of `/v1/settings`: theme-boot must read the theme synchronously before first paint                                                                                    |
| Device-local preferences | `platform.storage` + `src/lib/storage.ts`, keys in `config/storage-keys.ts` | `app.v1.theme` (raw string, read by theme-boot), `app.v1.zoom`, `app.v1.sidebar`, `app.v1.drafts` (versioned JSON envelopes); every read is try/catch + validation + default                 |
| Chat conversation state  | the chat runtime (`src/features/chat/state/runtime.ts`)                     | Rows, streams, drafts and follow state live outside React; see [Chat state](chat.md#chat-state)                                                                                              |

Storage keys are brand-neutral and versioned so a rebrand never orphans stored state. A raw key changes its
`.vN` suffix when its format changes; a JSON key keeps its name and migrates through the envelope's `v`.
