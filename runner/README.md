# cc-runner

The one process on a machine that holds the Docker or Podman socket. It makes project sandboxes from one fixed
template, acts only on its own containers, watches them, and dials the hub. Nothing else on the machine mounts the
socket, and no sandbox ever sees it. Findings this is built on: `docs/w0/A0.1-A0.2-sandbox.md`.

```sh
CC_RUNNER_CONFIG=/etc/cc-runner/runner.json CC_RUNNER_SECRET_FILE=/etc/cc-runner/runner.secret node runner/main.ts
```

The hub lists the runner in `RUNNER_SECRETS` (`{"<runnerId>": "<the same secret>"}`); the runner on the server's own
host is `FLEET_HUB_RUNNER_ID`, so its sandboxes count against the hub host's reservation.

| File                                 | What it is                                                                                                                                                                                                                               |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/vocabulary.ts`                  | The closed vocabulary: `info`, `hostStats`, `list`, `ensureSandbox`, `exec`, `stop`, `remove`, `stats`, `ptyOpen`/`ptyInput`/`ptyResize`/`ptyClose`. Ids and profile names only; unknown fields refused.                                 |
| `src/terminals.ts`                   | Interactive terminals in a sandbox: a TTY exec the runner attaches to (its own shell choice, the sandbox user, a fixed environment); output and exit go to the hub as `stream` frames; a close hangs the shell up.                       |
| `src/template.ts`                    | The one create body: cap-drop ALL, no-new-privileges, read-only root, noexec `/tmp`, pids/memory (no swap)/CPU caps, NetworkMode none, ONE bind through `Mounts`.                                                                        |
| `src/paths.ts`                       | The project folder `<root>/<scope>/<ownerId>/<projectId>`, resolved by the runner: UUID segments, no symlinks, a strict descendant of the realpath'd root, owned by the sandbox uid.                                                     |
| `src/runner.ts`                      | The vocabulary over the engine; the label guard; idle stop; exec wall-clock cap; OOM reports.                                                                                                                                            |
| `src/watchdog.ts`                    | The PSI thrash watchdog.                                                                                                                                                                                                                 |
| `src/capabilities.ts`                | Docker or Podman, rootful or rootless, `runsc` or the default runtime, whether a CPU cap can be set.                                                                                                                                     |
| `src/protocol.ts`, `src/dialback.ts` | The hub link: mutual HMAC handshake, then sealed, sequenced frames over an outbound WebSocket.                                                                                                                                           |
| `src/engine.ts`                      | The Engine API over the Unix socket (unversioned paths: Docker 29 refuses below 1.44).                                                                                                                                                   |
| `src/worker-mode/`                   | The runner on a worker (A3.6): driven in process by `cuck worker --sandbox-config`, not by a hub link; a session's folder is mapped back to this layout or refused. `host-engine.ts` is a test engine whose execs run as host processes. |

## The traps it is built around (A0.1, A0.2)

- **`-v` creates a missing source as a root-owned folder.** The template never sets `HostConfig.Binds`; the one bind
  goes through `HostConfig.Mounts`, which refuses a missing source, and the runner refuses a missing folder first.
- **A bind source follows symlinks on the host.** The runner `lstat`s every segment below the root and refuses a
  symlink, then checks the realpath is a strict descendant of the root's realpath.
- **A socket proxy is not containment** (it passed `Privileged`, `Binds:["/:/host"]` and stopped a stranger's
  container). The runner composes every request itself, and every exec, stop, remove and stats inspects the target
  first and refuses unless it carries `cc.runner=<id>` AND the `cc-sbx-` name prefix. A foreign container
  answers `not_found`, exactly like a missing one.
- **The memory cap is not always enough.** A cold run livelocked at its cap for 137 s with no OOM kill. The watchdog
  kills a sandbox whose `memory.pressure` full share stays at or above 10% over 20 s (and over the newer half of that
  window) while `memory.events max` keeps rising; the event says "Killed: thrashing at its 128 MiB cap (stalled on
  memory 15% of the last 20 s)."
- **Rootless Podman on the build host has no CPU cap** (`user@1000.service` delegates `memory pids`). The runner detects it
  (`CpuCfsQuota`), sets no `NanoCpus`, and the board says "No CPU cap".
- **SELinux relabels are never used.** `:z` relabels the host's files for every container; the Mounts API has no
  relabel option, so a sandbox on an SELinux-enforcing rootless Podman cannot write its folder yet (see Unproven).
- **gVisor** is used when the engine lists `runsc`; the board shows which runtime a machine gives its sandboxes.

## Networks

A sandbox is `none` unless its project opens a network; then it is `egress` (A4b.3, docs/architecture/sandbox-egress.md).
The recipes are fixed here so nobody reaches for a bridge (measured on the build host: a bridge reaches the router, the host's sshd and the
internet; a plain `--internal` network still reaches the host through its gateway):

| Mode     | Recipe                                                                                                                                                                                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `none`   | `NetworkMode: none` (the default).                                                                                                                                                                                                                                                          |
| `run`    | Built (A4.2, `src/run-network/`): `cc-run-<runner>-<runId>`, internal with `gateway_mode_ipv4=isolated`, holding only that run's sandboxes (each under its role's name) and its peer relays (one per remote Direct role, piped to its LAN address only); removed by `runClose`.             |
| `egress` | Built (A4b.3, `src/egress/`): a per-sandbox isolated internal network whose one other container is a relay into the runner's proxy socket; the proxy decides each request against the project's lists, refuses private ranges and the hub, logs it, and scans for canaries. Never a bridge. |
| `lan`    | The egress proxy with an allowlist, or `DOCKER-USER` firewall rules (a host change, unmeasured).                                                                                                                                                                                            |

## Proof

- `pnpm exec vitest run --project node runner` — the pure parts and a fake engine.
- `node scripts/verify/sandbox.ts` (through `heavy --mem 2`) — `verify-sandbox`: every containment claim
  against the real engine, each with a mutant runner that weakens exactly that claim and must be caught.
- `server/features/sandboxes/link.test.ts` — the link end to end against the real server.
- `node scripts/verify/egress.ts` (through `heavy --mem 4`) — `verify-egress`: the egress proxy's claims from inside real
  sandboxes, each with its mutant, then the same through the real server and a project's Network settings.

## Unproven

- an LXC container (unprivileged LXC): the template, `gateway_mode_ipv4=isolated` and the pids/memory caps are measured on the build host only.
- Rootless Podman: detected and reported; creating a sandbox on an SELinux-enforcing rootless Podman needs a private
  `:Z` copy or `label=disable`, neither of which the template uses yet.
- The optional I/O cap (`io.max`) is not set.
