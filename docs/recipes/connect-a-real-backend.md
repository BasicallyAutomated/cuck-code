# Connect a real backend

The app talks to its API only from `api.worker`, through one of two backends: the mock backend
(`src/api/worker/mock-backend.ts`, today) or `HttpBackend` (`src/api/worker/http-backend.ts`, wired and tested,
unused until you switch). This recipe is the client side of the switch. The server side, protocol by protocol, is
[api-contract › How a real backend connects](../api-contract.md#how-a-real-backend-connects); read it first.

A backend that already speaks the contract ships in `server/`: start there, or read it as the worked example ([backend overview](../backend/README.md)).

## Hand the contract to the backend team

- **`docs/openapi.json`** (OpenAPI 3.1, written by `pnpm contract:openapi` from the contract and the zod
  schemas): every endpoint, its parameters, request body, answer and the error envelope. Request bodies the client
  does not validate appear as `x-ts-type` (the TypeScript type name in `src/api/contract/`).
- **What OpenAPI covers poorly**, described as extensions in the same file and in prose in
  [api-contract](../api-contract.md):
  - SSE: `sendMessage` and `regenerateMessage` answer `text/event-stream`; `x-sse-data` is the schema of each
    event's `data` (`StreamEvent`); the event order is in [Streaming](../api-contract.md#streaming-sse);
  - WebSocket: `realtime` (`GET /v1/realtime`, upgraded) carries `x-websocket`: the frames
    (`RealtimeServerFrame`; client frames are the TypeScript type `RealtimeClientFrame`), the heartbeat and the
    close code 4401; the protocol is in [Realtime](../api-contract.md#realtime).
- **Fixtures:** the mock data in `src/mocks/*.mock.ts` validates against the same schemas the client uses
  (`tests/unit/api/schemas.test.ts`), so it is the reference for what a server's answers look like.

## Steps

1. **Base URL and CSP.** In `config/app.config.ts`, set `API_BASE_URL` and add its origin to `API_ORIGINS` (the
   CSP `connect-src` allowlist; `https://host` also allows `wss://host` for the WebSocket). Run `pnpm brand:sync`:
   it writes the native app's CSP from `config/csp.ts`. The web build sends the same CSP as headers
   (`webSecurityHeaders()` in `config/csp.ts`). Prefer a same-origin reverse proxy for `/v1/*` on the web; then
   `'self'` is enough. Never put an API key in the bundle.
2. **Switch the mode:** `API_MODE = 'http'` in `config/app.config.ts`. That is the backend of production builds
   (web and Tauri). Dev surfaces keep the mock whatever `API_MODE` says: the dev server, the e2e build (the suites,
   the gallery and `?mock=` need it) and Vitest. To point one build elsewhere, set `VITE_API_MODE` (`mock` or
   `http`) in the shell or a `.env` file: `VITE_API_MODE=http pnpm dev` runs the dev server against your
   staging server, and `VITE_API_MODE=mock pnpm build:web` makes a demo build on the mock. Any other value fails
   the build. The rule is `resolveApiMode()` in `config/app.config.ts` (tested in `config/app.config.test.ts`);
   vite.config.ts compiles it into each build as `__API_MODE__`, which `src/api/index.ts` hands to api.worker.
3. **Routes.** `HTTP_FRAGMENTS` in `src/api/worker/http/routes.ts` lists one fragment per feature
   (`src/api/worker/http/<feature>.ts`): the boot path's bundled with api.worker, every other one loaded with its
   schemas on the feature's first request (an http build carries no mock data, a mock build no zod). A route is
   usually the zod schema of its JSON answer: `HttpBackend` builds
   the request from the endpoint row and the `{ path, query, body }` params, and validates the answer. A route is a
   function only for answers that are not plain JSON (`src/api/worker/http/media.ts`) or need their own failure
   handling (`src/api/worker/http/auth.ts`). Nothing to change if the server follows the contract.
4. **The launch token.** `HttpBackend` holds the engine's per-launch token (`bearer`, from
   `src/api/worker/local-engine.ts`) in the worker's memory only: it never reaches the main thread. It is the
   `Authorization: Bearer …` of every request; a page the LAN gateway serves sends none (its cookie). There is no
   sign-in, no refresh and no token pair (L.13): a 401 asks where the engine is now (`reacquire`) once, and
   otherwise stands.
5. **SSE streaming.** `src/api/worker/sse.ts` parses the stream (any chunking); `HttpBackend` enforces the event
   order and routes deltas straight to the markdown worker. The server must not buffer the stream (for nginx:
   `X-Accel-Buffering: no`).
6. **WebSocket realtime.** `WebSocketRealtime` (`src/api/worker/realtime-socket.ts`) opens one socket while anyone
   listens: hello with the token and resume cursor, ping every 25 s, backoff up to 30 s, refresh on close code 4401.
   It only connects to an origin `connect-src` allows (step 1).
7. **Uploads and the media proxy.** `runChunkedUpload()` (`src/api/worker/http/uploads.ts`) does create → chunks →
   complete, with progress and cancel. Remote images (in messages, avatars, attachments) are never loaded by the
   webview: they go through `GET /v1/media/proxy`, and the client accepts raster types only (no SVG).
8. **Notifications.** New ones arrive over the WebSocket (`notification.created`); the list and unread count are
   plain endpoints. Nothing extra to connect.
9. **Prove the server speaks the contract:** `pnpm check:backend --url <engine> --token … --writes` checks every
   endpoint with the app's own client: [verify-your-backend](verify-your-backend.md).
10. **Verify against staging:** `pnpm dev` (or a preview build) against a staging server. In dev and e2e builds,
    `window.__app.requestLog()` lists every request with its outcome, and `window.__app.cspViolations()` must stay
    empty.

## Checklist

- [ ] `API_BASE_URL` set; its origin in `API_ORIGINS`; `pnpm brand:sync` run and committed.
- [ ] `docs/openapi.json` handed over and current (`pnpm check:openapi` passes).
- [ ] Every endpoint answers the documented shapes and the error envelope, with `x-request-id`.
- [ ] Auth: grants, refresh, sign-out, 401 handling; access tokens short-lived; refresh token survives reloads
      (cookie) or reloads sign out by design.
- [ ] SSE: unbuffered, terminal event always sent, cancel implemented.
- [ ] WebSocket: upgrades allowed through every proxy, idle timeout above 25 s, close code 4401 on a bad token,
      resume or `resync`.
- [ ] Uploads: size and type limits at create time; abandoned uploads expire; files served through the media proxy
      as raster images.
- [ ] Dev surfaces still on the mock backend (step 2), so `pnpm verify` stays meaningful.
- [ ] Request log clean and no CSP violations on staging.

## Tests to add

- The client side is already covered: `tests/unit/api/http-backend.test.ts`, `tests/unit/api/http-auth-uploads.test.ts`,
  `tests/unit/api/sse.test.ts` and `tests/unit/api/realtime-socket.test.ts`. Run them after any change to
  `src/api/worker`.
- A change to the contract (a field, an endpoint) follows [add-an-endpoint](add-an-endpoint.md) with its tests.
- Server conformance (does staging answer the schemas?) belongs to the backend's test suite, run against
  `docs/openapi.json`.

**Done when:** `pnpm verify` is green, every checklist item is ticked, and staging shows an empty CSP violation
log.
