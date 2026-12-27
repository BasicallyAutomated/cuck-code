# The engine

`server/` is the app's engine: Fastify on Node 24, SQLite through Kysely (`node:sqlite`), for the app's one person
on their own machine. The desktop app, the command line and `cuck serve` all run this engine, one per app folder
([the app](../architecture/local-mode.md)). It implements the API contract (`src/api/contract`) with the same zod
schemas the client validates with (`src/api/worker/http`), so the engine and the app cannot drift apart without a
test failing.

It grew from the template's reference backend, which also served accounts, organisations, the admin console,
account security, privacy, the developer platform, push and mail on Postgres with row-level security. That server
mode is archived on the branch `archive/server-mode` (L.1) and stripped from the release (L.11 to L.13).

## Run it

```sh
cp server/.env.example server/.env    # every setting, with its default
pnpm server:dev                       # migrate, then serve 127.0.0.1:8787 (restarts on change)
```

Run that way, it is a development engine in the repository's `data/` folder. The app itself starts the engine with
its own app folder, a fresh launch token and the app secret ([the app](../architecture/local-mode.md)).

| Command               | What it does                                                                   |
| --------------------- | ------------------------------------------------------------------------------ |
| `pnpm server:dev`     | watch mode, reads `server/.env`                                                |
| `pnpm server:start`   | `node server/main.ts` (environment variables only)                             |
| `pnpm server:migrate` | applies pending migrations and exits (`MIGRATE_ON_START=false`)                |
| `pnpm server:test`    | the engine's tests, each on a fresh SQLite database; pass paths to narrow them |

## Configuration

Environment variables only, validated at start (`server/core/config.ts`): a bad value stops the process with every
problem listed (exit 78). `server/.env.example` documents each one, and a test fails when a variable is added
without it. `HOST` defaults to `127.0.0.1` and the engine refuses to listen on anything but loopback, or without a
`LOCAL_TOKEN`. Every key the engine signs or seals with derives from one app secret kept in the vault (the OS
keychain, or `app-secret.key`, 0600, on a headless box).

A few variables shape features rather than infrastructure: `FLAG_RULES` (JSON) is what `GET /v1/flags` answers (a
flag on or off, or a rollout; flags it leaves out keep their config/flags.ts defaults); `HELP_CONTENT_DIR` and
`HELP_CHANGELOG_FILE` point the help module at your own articles and release notes; `LOCAL_SANDBOX=off` runs the
agent's commands directly instead of in the sandbox.

## The layout

| Path                              | What lives there                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------- |
| `server/main.ts`                  | the entry point: config, the app secret, start, signals                                     |
| `server/core/server.ts`           | the process: migrate, listen (loopback only), job worker, graceful shutdown                 |
| `server/core/app.ts`              | the Fastify app: request ids, traces, logs, CORS, the error envelope, health                |
| `server/core/http/routes.ts`      | `routes.add('<endpointId>', …)`: contract routes, validation, the guard                     |
| `server/core/http/idempotency.ts` | `Idempotency-Key` replay for writes                                                         |
| `server/core/db/`                 | the SQLite driver (one writer, read pool), the migration runner, the guard, the core tables |
| `server/core/jobs/queue.ts`       | the job queue (one `update … returning` claims a job: one writer)                           |
| `server/core/auth/principal.ts`   | who is asking (always the one person), and `requirePermission()`                            |
| `server/core/module.ts`           | the module shape (`ServerModule`) and the hooks between modules                             |
| `server/core/db/paging.ts`        | `keysetPage()`: cursor pagination for any collection                                        |
| `server/core/llm/`                | the model gateway (fallbacks, timeouts) and the provider adapters                           |
| `server/core/storage/`            | object storage: local disk (an S3-compatible store is optional)                             |
| `server/core/secrets/`            | the app secret and the keys derived from it                                                 |
| `server/core/app-folder/`         | the lock and the attach file: one engine per app folder                                     |
| `server/features/<id>/`           | one module per feature: routes, migrations, jobs, hooks, tests                              |
| `server/features/index.ts`        | the module list, `LOCAL_MODULES`, in order                                                  |
| `server/test/harness.ts`          | `testServer()` for module tests (a fresh SQLite database, the one person)                   |

## Requests

Every request gets an `x-request-id` (the caller's when it is sane, else a new one) and continues the caller's W3C
`traceparent` (or starts a trace); both are in every log line (pino, JSON) and echoed on the answer. Failures answer
the contract's error envelope (`{ error: { code, message, retryable, requestId } }`, docs/api-contract.md › Errors),
404s and malformed JSON included. Logs never carry tokens or keys: bodies are not logged, and the `authorization`,
`cookie` and `set-cookie` headers are redacted.

`GET /healthz` answers while the process lives; `GET /readyz` checks the database and turns 503 while the engine
drains. On SIGTERM: readiness goes 503, running agent turns pause at their next step boundary, the job worker
finishes its jobs, in-flight requests complete, the database closes; past `SHUTDOWN_GRACE_MS` it exits anyway.

## The one person

There is no sign-in. `server/features/auth/local.ts` answers every request as the app's one fixed person, who
belongs to one hidden organisation (`LOCAL_ORG_ID`) so that rows keep their `org_id`; nothing in a request can name
anyone else. The guard refuses a Host that is not a loopback name and a request without the launch token. The proof
is `server/core/auth/verify-local-principal.test.ts`. Handlers still call `requirePermission()`; the one person holds
every permission except the mode grant `code.mode.bypass`, held by nobody by default.

## Jobs

`enqueue()` inserts a job inside the caller's transaction (it exists only if the work commits). Jobs run at least
once: retries back off exponentially, and `dedupeKey` keeps one pending job per key. SQLite has one writer, so a
handler never holds a write transaction across a model call, file IO or anything else slow
(docs/architecture/local-mode.md › One writer, several readers).

## Models

An assistant chat's reply is a turn of the chat's agent, the same agent as a Code session
(`server/features/chat/agent.ts`, `server/features/sessions/service.ts` › `reply`), paid through the AI accounts under
the `chat` ledger feature. The model picker and the gateway come from `services.models` (`server/core/llm/gateway.ts`): `LLM_MODELS` lists the models offered
(`provider/model`), `LLM_DEFAULT_MODEL` picks the default and `LLM_FALLBACK_MODELS` the chain tried when a provider
fails before its first token. Adapters stream from OpenAI and any OpenAI-compatible server
(`OPENAI_COMPATIBLE_BASE_URL`: vLLM, LM Studio, llama.cpp), Anthropic, Google and Ollama; a provider is offered only
when its key or URL is set. The app's AI accounts (keys in the vault, pools per project and the app default) are the
`accounts` and `ledger` modules. The `fake` provider (`fake/echo`, `fake/think`, `fake/fail`; `LLM_FAKE_DELAY_MS`)
answers deterministically, for tests and the conformance kit.

A model server of the person's own (`server/core/llm/self-hosted.ts`: a loopback or private-network ADDRESS, never a
host name) may be an OpenAI-compatible account over plain http (a LAN llama.cpp gateway, such as buildbox's in front of
`openai/qwen3.8-27b` and `openai/inkling-2-mini`); it is sent `max_tokens`, and its adapter is built with `coldStart`
(`server/core/llm/providers/openai.ts`): the call asks not to be held (`x-local-model-wait: 0`), and a 503 that says
the model is loading (llama.cpp's "Loading model", the gateway's `model_loading`) or that the other model is still
answering (`model_busy`) is a wait, retried after its Retry-After for up to `LOCAL_MODEL_START_MS` (240 s); the
gateway's `model_reserved` (the other model was started by hand on that machine, and the gateway never stops it) fails
at once with that reason. The wait is said once as a `status` model event, which the agent's model port shows in the
reasoning ("The local model is starting…", never sent back to the model); the billing router does not count it as
streamed, so a start that never finishes still falls to the chain's next model. The GPU fleet's gateway instead
answers a streamed call at once and says its cold start in SSE comment lines before the answer
(`: fleet: loading <model> on <node> (<gpu>) <n>s` every 2 s, then `: fleet: replica <jobId>`): any OpenAI-compatible
adapter says each new place as a `status` with its `detail` (the Code tab's line: "Loading qwen4-35b-a3b on node7
(RTX 5090)… 0:42") and `model-ready` once loaded; the lines are events, so the gateway's first-event timeout
(`LLM_TIMEOUT_MS`) never cuts a load, which may run up to `FLEET_LOAD_MAX_MS` (15 min). An agent's call (a chat's,
a session's, a worker's) that says nothing for 5 min (the worker bound, `WORKER_FIRST_WORD_MS`) ends as a timeout
(`server/features/accounts/first-word.ts`): a picked model's reply says it "did not start answering in 5 min", a chain
goes on to its next model; a server's own "starting"/"busy" wait keeps its own limit, and "ready" starts the bound
again. A self-hosted model
(`isSelfHosted` in `@cuckcode/model-routing`: Ollama, `local`, or $0 in and out) is in a job's DEFAULT chain only when
no hosted model can do that job (`defaultChains`), so a hosted model's same-tier fallback never lands on a person's
own GPU: it is used when picked by name (the model picker, a chain row).

## Storage

Uploads go to `services.storage` (`server/core/storage/`): `STORAGE_DRIVER=local` writes under `STORAGE_LOCAL_DIR`.
Chunks are written as parts, so a file never sits whole in memory. `UPLOAD_MAX_BYTES` caps each file; finished
uploads are served through `/blobs/:id` links signed with the app secret, so they open after a relaunch.

## Realtime

`GET /v1/realtime` is the contract's WebSocket (docs/api-contract.md › Realtime; `server/features/realtime/`).
Modules publish with `ctx.services.hooks.publishRealtime(ctx.db, audience, event)` inside their own transaction:
stored events are rows in `realtime_events`, sent to the engine's sockets once their transaction commits, so a
client that reconnects with its last cursor gets what it missed (up to 500 events, kept for
`REALTIME_REPLAY_SECONDS`), otherwise `resync`. Ephemeral events (typing, viewers) are not stored. The socket answers
only the guard (a loopback Host and the launch token); the LAN page reaches it through its own proxy.

## Notifications

`ctx.services.hooks.notify(ctx.db, { userId, orgId, kind, title, body, … })` stores a notification, pushes
`notification.created`, and enqueues one `notifications.deliver` job per enabled delivery channel. The app has no
mail and no push of its own: the desktop app shows notifications as OS notifications, and a linked hub forwards
attention items to the person's phone (L.21). A new channel is a `NotificationChannel` (`server/core/events.ts`)
listed in `server/features/notifications/channels.ts`.

## Outbound requests

Anything a person can type into a URL field (a trigger's webhook, an integration, a code app's fetch) is an SSRF
risk, so the engine calls them only through `server/core/net/safe-fetch.ts`: https only, no credentials in the URL,
no local or internal names, no private, loopback, link-local, carrier-grade-NAT, multicast or reserved address;
every address a name resolves to must be public and the connection goes to the address that was checked; redirects
are not followed; the whole call has a timeout and the answer a size cap. Signed outbound webhooks (the triggers,
A2b.5) use `server/core/webhooks/`, with keys derived from the app secret.

## Outside engines and Claude accounts

`server/features/engines/` runs a session on Claude Code (`claude -p`) or OpenCode (`opencode serve`), and
`server/features/accounts/claude.ts` assigns each project one Claude account, strictly; the page is
[outside-engines](outside-engines.md).

## Help and feedback

`server/features/help/` implements `src/api/contract/help.ts` for a team that serves help from the engine
(`HELP_SOURCE` set to `remote`; [write-help-articles-and-changelog](../recipes/write-help-articles-and-changelog.md)).
Articles are the markdown files of `help/` (or `HELP_CONTENT_DIR`); release notes are `CHANGELOG.md`
(`HELP_CHANGELOG_FILE`).

## Audit log

`ctx.services.hooks.recordAudit(ctx.db, { orgId, action, actorId, … })` appends to the log in the caller's
transaction. Each event stores `sha256` over its fields and the previous event's hash
(`server/features/audit/chain.ts`), so the log is a hash chain, and `GET /v1/admin/audit/verify` recomputes it:
`broken` names the first event that does not match.

A module that holds something about a coding project OUTSIDE the database (app-link: the hub's job link; previews:
the running dev server and game servers, stopped and their ports given back) provides
`releaseProject(projectId, services)`: `deleteCodeProject` (`server/features/code/projects-delete.ts`) calls every
module's before the project's rows go, outside any transaction, and reports what each could or could not let go of.

## Shipping it

The engine runs its TypeScript sources directly (Node type stripping; no build step). It ships two ways: inside the
desktop app (a pinned Node runtime and the files listed in `scripts/native/engine/bundle-list.json`,
[the release bundle](../architecture/local-mode.md#the-release-bundle)) and as the `serve` container
(`docker/serve/README.md`). Both carry `server/THIRD-PARTY-NOTICES.txt`, the licence notices of the npm packages the
engine ships: `pnpm licenses:gen` writes it, `pnpm check:licenses` fails while it is stale ([licensing](../licensing.md)).

## Conformance

`pnpm check:backend --url <the engine> --token <launch token> --area <area>` runs the conformance kit
([verify-your-backend](../recipes/verify-your-backend.md)) against a running engine: every probe of the chosen areas
over HTTP, with a table per area at the end. `node server/features/code/check-backend.ts` does it for the code area
against a real stack it starts itself.

## Removing a module

Delete `server/features/<id>/` and its line in `server/features/index.ts`. Its migrations stay recorded in
`schema_migrations` and its tables stay in existing app folders (the runner reports the missing files, it does not
drop anything): write a migration in another module that drops them if you want them gone.
