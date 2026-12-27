# Verify your backend

`pnpm check:backend` proves that a live server speaks the API contract the app was built against
([api-contract](../api-contract.md)). It drives the server with the app's own HTTP client (`HttpBackend` from
`src/api/worker/http-backend.ts`), so a pass means the shipped app works with that server: the same requests, the same
zod validation of every answer, the same stream grammar, the same launch-token bearer. It reads the endpoint table from the
contract, so an endpoint you add is checked the day you add it.

## Steps

1. **Run it read-only first.** Point it at an engine (the app folder's, or a test one) with its launch token, the
   attach file's `token` (there is no sign-in and nothing to refresh, L.13):

   ```sh
   CHECK_BACKEND_TOKEN=… pnpm check:backend --url http://127.0.0.1:<port>
   ```

   `--token <launch token>` works too (the token is never printed). Without one, the endpoints are probed with no
   credential, and the engine refuses them.

2. **Read the report.** One line per failure and per skip, grouped (`--verbose` lists the passes too):
   - `connect`: the server answers, and an unknown route is a 404 with the error envelope.
   - `auth`: a wrong token is 401; no token is 401; `POST /v1/auth/refresh` (the stale refresh path) is 404
     `not_found`, because nothing is refreshed.
   - `contract`: every `GET` answers its contract type. Path parameters come from the collection above
     (`/v1/conversations/:conversationId` reads the first id `GET /v1/conversations` lists) or from
     `--fixtures ids.json` (`{ "documentId": "…" }`). The detail of a failure lists the field paths that do not
     match (`unknown: data.0.updatedAt:invalid_format`).
   - `errors`: every route with an id, sent an id that does not exist, answers the envelope (`not_found` for reads;
     `not_found`, `validation`, `conflict` or `forbidden` for writes; a 2xx for an idempotent DELETE), and every
     error answer of the whole run carried the envelope with a request id.
   - `pagination`: per cursor page: `limit`, newest → older → back to the newest with the cursors, the 100-item clamp,
     and `validation` for `limit=0`, a malformed cursor and `before` with `after`.
   - `streams`, `uploads` (with `--writes`): send, regenerate, edit and cancel over `text/event-stream`; a
     three-chunk upload with progress per chunk, and cancel with DELETE.
   - `realtime`: `hello` → `ready`, `ping` → `pong`, a stale cursor → `resync`, a refused token → close 4401; every
     frame is validated.

   Each failure prints a `fix:` line pointing at the contract section it breaks.

3. **Run the writes against a test server.** `--writes` adds the checks that create data: it creates a
   conversation, streams replies into it, uploads a small file, creates a document and a folder, then deletes what it
   created. Use a test account on a test or staging server.

4. **Put it in CI.** `--json` prints the report as JSON, `--report <file>` writes it as well; the exit code is 0 only
   when nothing failed (`--strict`: also when every contract endpoint was exercised). The template's own CI runs
   `pnpm check:backend --mock --writes`: the mock backend served over HTTP (`pnpm mock:server`,
   `scripts/mock-server/server.ts`), which is also a stand-in server for `VITE_API_MODE=http` builds.

5. **Teach it your new endpoint, when it needs teaching.** Most endpoints need nothing. Add a probe in
   `scripts/check-backend/probes/<feature>.ts` (or `probes/core.ts` for core endpoints; one import and one spread line in `probes/index.ts`) when an endpoint needs a specific query (a required filter), cannot be read
   generically (binary), or should be exercised by `--writes` (a create: its body and its clean-up). A numeric or
   boolean query parameter also needs a line in the mock server's `QUERY_TYPES`.

## Backend checklist (what the kit expects, in one place)

- Every non-2xx answer carries `{ "error": { "code", "message", "retryable", "requestId" } }` with a non-empty
  request id (also send it as `x-request-id`); unknown routes and ids are 404 `not_found`.
- Answers match the contract types exactly (extra fields are ignored; missing or mistyped ones fail).
- Cursor pages follow [Pagination](../api-contract.md#pagination); invalid page queries are `validation`.
- Streams follow [Streaming (SSE)](../api-contract.md#streaming-sse), unbuffered, with `…/cancel`.
- `/v1/realtime` follows the wire protocol in [Realtime](../api-contract.md#realtime), including 4401 for a refused
  token.
- One launch token per engine start, the bearer of every request; 401 for a wrong or missing one; no
  `/v1/auth/refresh` (404).
- Uploads: create → chunks in order → complete; DELETE cancels; the `Attachment` reports the real size.
- `GET /v1/status` answers anonymously ([Service status](../api-contract.md#service-status)).

## Tests to add

- A probe you add in `scripts/check-backend/probes/<feature>.ts` runs against the mock server in
  `scripts/check-backend/check-backend.test.ts` (part of `pnpm test`); keep it passing there.
- A change to the kit itself: extend that test, including the broken-server case (a check that cannot fail proves
  nothing).

**Done when:** `pnpm check:backend --url <your server> --writes` passes against your staging server, and
`pnpm verify` is green.
