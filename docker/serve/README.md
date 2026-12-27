# The always-on instance (`serve`, in a container)

One container that runs the engine and the web UI (`serve`, L.16). It does not build or test anything: those run on
the machines a person picks through the agents. linux/amd64, non-root (uid 10001), sized for a 3 GB cap.

```sh
docker build --platform linux/amd64 -f docker/serve/Dockerfile -t serve:local .   # context: the repository root
docker run -d --init --name serve --cpus 4 --memory 3g --memory-swap 3g -p 47800:47800 -v serve-data:/data \
  -e SERVE_PASSWORD_FILE=/run/secrets/serve_password serve:local
```

Nothing here is deployed by this repository. The compose file that does it belongs to the host project.

## The contract

| What                | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password            | `SERVE_PASSWORD_FILE` (path to a file, first line used; a Docker/compose secret) or `SERVE_PASSWORD` (8 to 128 characters). The file wins. It seeds the page's password; one changed in the app is kept (below). `SERVE_PASSWORD_RESET=1` replaces it. Neither: the no-password mode (below).                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Data                | `/data`, a volume, owned by uid 10001 (a bind mount needs `chown 10001:10001`). The database, the app secret (`app-secret.key`, 0600), projects, logs and the page's state (`lan.json`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Projects            | `/data/projects` (the engine's projects root, always `<data>/projects`). A separate bind over it puts the projects on another disk while the databases stay on `/data`; never put `/data` itself on a network share (SQLite on NFS corrupts). On a share that shows every file as another owner (an NFS export that squashes access), the image's git (`git-shim.sh`, `/usr/local/bin/git`) trusts the repositories under its roots and nothing else: the projects root and the worktrees root `<data>/worktrees` (`WORKTREES_ROOT`: the engine's working trees, on `/data`'s local disk, whose git directories live in the share), `SERVE_GIT_TRUSTED_ROOTS` to list others (`SERVE_GIT_TRUSTED_ROOT` still works); on local disk it is plain git. |
| Page                | TCP **47800**, on `SERVE_BIND` (default `0.0.0.0`). Sign-in at `/__lan/login`; one password, no accounts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Preview origin      | TCP 47801 (previews and published builds). The page redirects to `http://<SERVE_BIND>:47801`, so previews work only where that address is the one clients use (host networking with `SERVE_BIND` set to the host's address).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Worker gateway      | TCP 47802, where paired workers dial in over TLS. It binds and advertises `SERVE_BIND`, so with `0.0.0.0` workers are told `https://0.0.0.0:47802`: for workers, use host networking with `SERVE_BIND` set to the host's address. Swarm discovery is UDP 47803 on the LAN only and does not cross a bridge network.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Build id            | `CUCK_BUILD_ID` in the image's environment, `cc-<12 hex of the commit>`, baked by the self-update build (`packaging/self-update/bin/build`, `--build-arg CUCK_BUILD_ID=…`, with the commit as the `org.cuckcode.commit` label). Empty in a hand build: such an image runs normally but cannot update itself, because it does not know which commit it is (docs/recipes/self-update-your-own-cuck-code.md).                                                                                                                                                                                                                                                                                                                                          |
| Health              | `HEALTHCHECK` runs `healthcheck.ts`: the engine's `/healthz` (loopback port read from `/data/engine.attach.json`) and the page port, on `SERVE_BIND` when that is one address, else loopback. The page itself does not proxy `/healthz`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Memory              | `NODE_OPTIONS=--max-old-space-size=2048` for a 3 GB cap (`--memory 3g`). Raise both together.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Sandbox             | `LOCAL_SANDBOX` defaults to `on`: each session's commands run in bubblewrap (no network, with the network, or free: the session's settings). The container must allow user namespaces (`docs/design/deploy/apphost`: an AppArmor profile with `userns`, `seccomp-bwrap.json`, `systempaths=unconfined`); one that does not runs them directly and logs it once. `off` turns it off.                                                                                                                                                                                                                                                                                                                                                               |
| Other engine config | Any server variable (`server/.env.example`: vendor keys, `LAN_PORT`, `WORKER_GATEWAY_PORT`, ...) passes through.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Models              | The picker offers what the vendor keys can pay for: `ANTHROPIC_API_KEY`, `FIREWORKS_API_KEY`, `OPENAI_API_KEY`, or `OPENAI_COMPATIBLE_BASE_URL` (+ `_API_KEY`), in the environment or added in the app (Settings › My AI accounts). Each vendor's own list fills it; `LLM_MODELS` only pins entries to its top, `LLM_DEFAULT_MODEL` names the default. No key: only the test model.                                                                                                                                                                                                                                                                                                                                                                 |

## Changing the password

`SERVE_PASSWORD` / `SERVE_PASSWORD_FILE` is the START-UP password: it sets the page's password the first time, and a
password changed in the app afterwards is kept at every restart (the page's state, `lan.json` in `/data`). Change it
on the running instance with

```sh
docker exec -i <container> /app/entrypoint.sh cli password      # the new password on stdin; --none removes it
```

or in Settings › Network of a desktop app on this engine. The web page served from the container does not offer
Settings › Network (the page's control route answers its own machine only, docs/architecture/lan-page.md).
Forgot it: set `SERVE_PASSWORD` (or the file) and `SERVE_PASSWORD_RESET=1`, recreate the container once, then unset
`SERVE_PASSWORD_RESET`. With no start-up password, the reset removes the stored one.

## No password

With neither `SERVE_PASSWORD_FILE` nor `SERVE_PASSWORD` the container still starts, prints a warning, and serves the
page with no sign-in (owner Q11: a warning, never a block). Anyone who can reach the port can use the engine. Set a
password, or keep the port on a network you trust.

## Local mode, explicitly

The entrypoint sets the data folder, `LOCAL_VAULT_STORE=file`, `LOCAL_SANDBOX`, `LAN_BIND` and `LAN_WEB_ROOT` itself and
starts `serve --lan`. It does not rely on release defaults (L.15 is separate). The password goes to the engine on stdin,
never on a command line.

## Claude Code accounts

The image carries the official, unmodified Claude Code (`claude`, 2.1.339, Anthropic's own
`@anthropic-ai/claude-code-linux-x64` package pinned by version and sha512 integrity, no install script; Anthropic's
software under Anthropic's terms, its LICENSE.md beside it in `/opt/claude-code`). A project with a Claude account
runs its sessions on it as that account (docs/backend/outside-engines.md § Sessions on a project's Claude account).
The start-up log names its version (`engines: Claude Code found`), and Settings › Claude Code accounts shows it
(`GET /v1/ai-claude-code`). Each account signs in once, from that page (Sign in › Start Claude Code's sign-in): a
terminal in the page runs Claude Code's own `claude auth login` in the account's folder under `/data`, the person opens
the link and pastes the code back; nothing of the sign-in is read or kept by the engine. Claude Code's own updater is
off (`DISABLE_AUTOUPDATER=1`), so the pinned version is the one that runs; bumping it is a version at least two weeks
old plus its integrity, in the Dockerfile and tests/node/serve-image-tools.test.ts.

## Codex accounts

The image carries OpenAI's official, unmodified Codex CLI (`codex`, 0.169.0: the `@openai/codex@0.169.0-linux-x64`
native build, pinned by version and sha512 integrity, no install script, its voice add-on left out; Apache-2.0, its
package.json beside it in `/opt/codex`). A chat on the Codex harness runs its `codex app-server` as one of the person's
accounts: a ChatGPT plan, signed in once from Settings › Harnesses (a terminal in the page runs Codex's own
`codex login --device-auth` in the account's own CODEX_HOME under `/data`; the person opens OpenAI's link and enters
the code it shows there), or an OpenAI key. The start-up log names its version (`engines: Codex found`). Codex's own
update check is off for every run; bumping it is a version at least two weeks old plus its integrity, in the
Dockerfile and tests/node/serve-image-tools.test.ts.

## Proof

T1 for this image (one run, see the lane report): build, run with a temp data folder and a password, `/healthz` 200,
the page served after sign-in, a request without the password refused, memory under the cap, and the engine's own
tools present (`git --version`, `ssh -V`, `command -v script`, checked at build time too), then New project creates a
project, one file uploads to a chat, and Lab › Models loads its catalogue.
