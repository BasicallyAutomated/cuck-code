# Previews and published builds

Ledger A2c.1, A2c.3, A2c.4, A2c.5, A2c.6 and A2c.7. Design: DESIGN.md § Hosting browser projects as Front Pages. What
a page can do at an opaque origin was measured in w0/A0.6. In this document, "the hub"
is the server.

## The pieces

| Where                                       | What                                                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `src/api/contract/previews.ts`              | the contract: live preview, check, publish, rollback, compare, share, game server, open                    |
| `server/features/previews/`                 | the module: the contract routes, the raw `/pv/` and `/p/` routes, and the WebSocket upgrades               |
| `runner/src/preview/`                       | port forwards into a sandbox, done without a network (below)                                               |
| `src/features/code/views/preview/`          | the Previews panel (a bottom-panel tab, or a sheet on a phone), plus the set-up, publish and share dialogs |
| `packages/agent-runtime/src/tools/previews` | `open_preview`, `publish_build`, `list_builds`, `preview_server`, over a `PreviewAccess` the host provides |
| `scripts/verify/previews.ts`                | `verify-previews` (it launches `server/features/previews/verify-previews.ts`)                              |

## Reaching a port in a network-`none` sandbox

Sandboxes keep `NetworkMode: none`, and the runner's network modes are unchanged. A dev server or game server
listens on `127.0.0.1` inside its sandbox. The runner reaches it through an exec of a small bridge
(`runner/src/preview/bridge.ts`), using Node and falling back to Python 3. The bridge's stdin and stdout are piped
to a TCP connection on that port inside the sandbox. The vocabulary adds `portOpen`, `portWrite`, `portEnd` and
`portClose`. The bytes come back to the hub as `port.data` and `port.end` stream frames.

Limits on forwards:

- only into the runner's own running sandboxes;
- only to unprivileged ports;
- at most 64 forwards per sandbox and 512 per runner;
- writes are at most 48 KiB, and the hub waits for each one.

An open forward counts as activity, so a viewed preview is not idle-stopped.

On the hub, `PortSocket` presents a forward as a Node stream. Node's HTTP client takes it through
`createConnection` (with no `agent`), so the proxy is ordinary HTTP. A WebSocket upgrade is spliced into raw bytes.

## Routes

The project's code is always served on the hub's own address. Every response carries
`Content-Security-Policy: sandbox allow-scripts allow-pointer-lock allow-popups allow-forms`, without
`allow-same-origin`. The headers on these responses follow fixed rules:

- `Set-Cookie` is dropped, on 101 handshakes too.
- Its own assets get `Access-Control-Allow-Origin: *`, never with credentials.
- `Referrer-Policy` is `no-referrer`.
- `Cookie`, `Authorization` and `X-Forwarded-*` are never forwarded in.

| Route                              | What                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `/pv/<projectId>/`                 | live preview entry: public is let in (woken), password asks, anything else 403 |
| `/pv/<projectId>/c/<cap>/…`        | the dev server through the proxy; WebSockets too (hot reload)                  |
| `/p/<pageId>/`                     | page entry: the same, for the page's current version                           |
| `/p/<pageId>/c/<cap>/…`            | the version's files; HTML gets the storage shim first in its head              |
| `/p/<pageId>/c/<cap>/__cc/storage` | the shim's saves (PUT; per page and viewer; 1 MiB)                             |
| `/p/<pageId>/c/<cap>/ws`           | the page's one socket: its game server                                         |

A capability (`capability.ts`) is an HMAC token signed with a key derived from the app secret (L.2), one key per purpose
(`page` or `live`). It names the page or project, the version, the viewer and an expiry, which is two hours by
default.

- An expired token is answered 410; a forged or foreign one, 403.
- Signed-in people open a preview or page through the contract (`openLivePreview`, `openBuild`), which answers the
  capability URL. The app opens it in a new window, never inside itself.
- A capability names its version, so a rollback never mixes bytes for a page that is already open.

## Stopping and restarting the live dev server

A live preview's dev server can be stopped and started again on purpose, from either surface:

- **People** (`stopLivePreview` / `restartLivePreview`, `POST …/previews/live/{stop,restart}`, the same `work`
  permission `setLivePreview` uses): the Previews panel's live row has Stop (while running or starting) and Restart
  (while running).
- **Agents** (`preview_server`, `action: 'stop' | 'restart'`): offered only where the host's `PreviewAccess` provides
  `controlLive`; `previewAccessFor` maps it to the service.

`stopLive` awaits an in-flight wake before stopping, so a process the wake starts is stopped too and none is orphaned;
`restartLive` is stop-then-wake inside the service, so no visit slips between the two. A stopped preview wakes again on
the next visit or `open_preview`. Proof: `server/features/previews/stop-restart.test.ts` and
`server/features/previews/preview-server-tool.test.ts` (the tool through the real port into the real service).

## Publishing

A publish walks the build folder: regular files only, symlinks skipped, at most 10,000 files and 1 GiB, nothing
under `__cc/`. Next it runs the A0.6 check (`works-check.ts`). It refuses, naming each blocker, when the build needs a
service: URL workers, `SharedArrayBuffer`, `indexedDB.open`, root-absolute asset paths, or no `index.html`. Then it
checks the project's storage limit (A1.5). The refusal names whose limit it was ("your project storage", "the
organisation's").

The bundle is copied to `<subject folder>/.cc-builds/<pageId>/<version>/` with a manifest of SHA-256 hashes. Because
it sits in the subject's folder, it counts toward the subject's limit by construction. A version never changes:
rollback moves `current_version`, and compare diffs the two manifests.

## Shares

A share is private, named people, password or public (`access.ts`). People who can see the project are always let
in.

- Named people are let in through `openBuild` and `openLivePreview`. They must be signed in.
- **Following a link.** The `/p/<id>/` and `/pv/<id>/` entries read no session (an opaque page sends none, and a bare
  request is never treated as signed in), so for a private or named-people share they answer 403 with a notice. The
  notice links to `/code?open=p:<pageId>` (or `pv:<projectId>`), the app's landing (`views/shared-open`, a lazy chunk).
  Signed in, the app asks the contract, which knows the person: a named person gets a capability link and an Open
  button (the page opens in its own window, never inside the app); anyone else gets the private notice. An anonymous
  visitor sees the hub's notice and has to sign in first. `landing.ts` builds the link.
- Password guesses are rate-limited, 10 per 10 minutes per address. Passwords are stored as scrypt hashes.

## Multiplayer

A page's game server is its project's own command, run in the project's sandbox and reached only through the page's
`/ws`.

- It starts on the first join: the hub runs the command, then waits up to 30 s for the port.
- It stops on the last leave: its process tree is killed from a pid file.
- It is killed at its time cap, and its players are disconnected.
- A join past the player cap is refused with 503.
- CPU and memory are the sandbox profile's caps.
- A public page is held to 8 players and 30 minutes, whatever it asks for.
- The runner's exec cap (the time cap plus 60 s) is the backstop.

## Deleting a project

Deleting a project (`server/features/code/projects-delete.ts`) calls the module's `releaseProject` hook before the
project's rows go. Its live preview's dev server is stopped (one still starting is waited for first), its pages' game
servers are stopped and their ports given back, and nothing of it is kept in memory. Other projects' previews keep
running. Proof: `server/features/previews/release-project.test.ts`.

## Choices

A session puts a decision to its person with `propose_choices` (the previews tool folder; it is offered only where the
host provides `PreviewAccess.proposeChoices`): two to eight options, each a short title, an optional description and
optionally a published page of the project (publish each variant first). The tool returns a link,
`/code?choices=<id>`, and tells the model to stop: like `ask_user`, the answer is the session's next message.

- **The Choices page** (`views/choices`, a lazy chunk) shows the options side by side from a medium window up and
  stacked on a phone. Each option can open its page in its own window.
- **Who may do what** (`choices.ts`, the one place): propose is the session's own person in the session's own
  project; read is anyone who can see the project (`canPick` says whether they may pick); pick is the session's own
  person only. A stranger gets 404, a member who is not the session's person gets 403.
- **The pick** is claimed by a compare-and-set on the row (the first pick wins; a second is 400), then delivered
  through the sessions service's `reply`, the door the person's own messages use, so the session's mode, ceiling and
  busy checks apply. The run key is derived from the choice, so a repeated delivery re-attaches instead of starting
  a second turn. A delivery that fails (the session is busy answering) is undone: the choice stays open.
- **The pick as a part.** The turn the pick starts carries a `choice_pick` part from its start (which option, of how
  many, the question, when; `src/api/contract/agent-parts.ts`), saved with the turn like its cards; the model still
  reads the pick as text. The Code tab draws it as a card (`src/features/code/views/choices/pick-renderer.ts`).

- `access-port.ts` is the host side of the previews tools for one person, run in their tenant scope. A live session is
  offered them through the server's tool sets (`server/features/tools/index.ts` › `serverToolSets`). Proof:
  `node scripts/verify/sessions.ts --only wiring`, check 3 (with the previews tools dropped as the mutant).

## Proof

Run it through the memory gate. It needs Docker, `python:3.12-alpine`, `alpine:3`, `pgvector` and Playwright's
Chromium:

```sh
HEAVY_LEAD=1 heavy --mem 6 --name verify-previews -- node scripts/verify/previews.ts
```

It runs 13 checks against a real server and runner, each with a mutant that must be caught: hot reload, share
access, share landing (a named person lands; an anonymous visitor and a stranger get the private notice; a public link
serves only its bundle), the opaque page (a planted fetch), own socket only, the storage limit, rollback, the expired
capability, choices (a session proposes through its tool; a member and a stranger are refused; the pick reaches the
session as its next message and its transcript; two mutants), game start, game last leave, the game time cap, and
network-none.

The real-GPU check at the opaque origin (A2c.3) is its own script and needs a GPU rig:

```sh
rq run --class linux-gpu --tier T1 --mem 6 --name verify-previews-gpu -- node scripts/verify/previews-gpu.ts
```

It serves a probe page with the shipped header set, loads it as a full window in Chromium on the GPU, and requires an
opaque document, WebGL2 on a GPU renderer (not SwiftShader), a drawn scene in the screenshot, and reports WebGPU. The
same probe on forced software GL must be flagged; a classifier that flags nothing fails that control.

Unit tests:

- `server/features/previews/previews.test.ts`
- `runner/src/preview/forward.test.ts`
- `packages/agent-runtime/src/tools/previews/index.test.ts`

The browser walk is `tests/e2e/shell/code.previews.spec.ts` (desktop and phone, four states, the dialogs).

## Not done

- Dev servers that emit root-absolute URLs (Vite's `/@vite/client`, `/src/main.ts`) escape the capability path;
  they need a fixed base the server is started with. Relative-URL dev servers work, hot reload included.
- Worker-hosted game servers (A3.6).
- The Game HUB relay (P.10).
- A way for named people to land on a page from its link while signed out. Today they open it from the app; the
  hub's auth is bearer-only, so a top-level visit to `/p/<id>/` has no session.
- Embedding a preview inside the app.
- A per-page cross-origin-isolation switch for threaded builds.
- Real-GPU WebGL and WebGPU, and Safari.
