# Hermetic test runs

A test run never touches the machine it runs on (ledger A3.29). No browser or app opens on anyone's desktop, nothing is written outside the run's folder, the real home directory and the credentials in it are unreadable, and the network reaches only the hosts the run declares. The runner enforces it, and a test that tries anyway FAILS: each attempt is a breach, reported as a failed check that names the test that did it.

It exists because a CLI test once opened two browser tabs on the owner's desktop for hours (2026-11-16). That test was fixed (the CLI never opens a browser for a process nobody is watching), and it now runs on the fakes below, so a regression fails instead of opening a tab.

## The pieces

| Where                                      | What                                                                                                                                                                                                                                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `runner/src/hermetic/run.ts`               | One run: makes its folder (home, temp, runtime, the shims, the breach log), opens the run's own egress proxy with the declared hosts as its allow list, answers the shell line that runs a command inside, and gathers the breaches. |
| `runner/src/hermetic/env.ts`               | The run's environment, built from nothing: only PATH, the locale and the terminal are inherited. HOME, the XDG folders, TMPDIR and the Windows profile folders point into the run; BROWSER and the openers on PATH are the shims.    |
| `runner/src/hermetic/shims.ts`             | One recording script per opener name (`xdg-open`, `open`, the browsers): run, it writes a line naming itself and the running test, opens nothing and exits 0.                                                                        |
| `runner/src/hermetic/preload.ts`, `guard/` | The guard loaded into every Node process of the run (`NODE_OPTIONS=--import`): files, network and spawns are checked before they happen, a breach is refused and written down with the running test.                                 |
| `runner/src/hermetic/isolation.ts`         | The namespace, when the machine can make one (bubblewrap in a user namespace): no network but loopback, the filesystem read-only but the run's folders, the real home replaced by an empty "trap".                                   |
| `runner/src/hermetic/inner.ts`             | Runs inside: a loopback relay to the proxy's socket (the only way out of the namespace), then the command in a shell.                                                                                                                |
| `runner/src/hermetic/breaches.ts`          | Reads the guard's log, the shims' lines, the proxy's refusals and the trap back as one list, with repeats folded.                                                                                                                    |
| `runner/src/hermetic/copy.ts`              | Each breach in a sentence, in English, Spanish and Portuguese.                                                                                                                                                                       |
| `server/features/test-runs/hermetic/`      | `hermeticExecutor(inner)`: wraps any background-test executor that runs on this machine, and folds the breaches into its results (`report.ts`).                                                                                      |
| `tests/support/hermetic/`                  | The fakes a test uses instead (below), and the verify's planted tests.                                                                                                                                                               |

## What counts as a breach

| Kind         | When                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `browser`    | A browser or desktop app was started: an opener by name or path, a shell line starting one, `cmd /c start`, `rundll32 url.dll`. |
| `home-write` | A write into the real home directory (from the password database, never HOME).                                                  |
| `home-read`  | A read of the real home's dot-folders and dotfiles (`.ssh`, `.aws`, `.config`, `.npmrc`): where credentials live.               |
| `write`      | A write outside the run's folder anywhere else.                                                                                 |
| `network`    | A connection to a host the run did not declare. Loopback (the run's own stubs) and the run's proxy are always reachable.        |
| `socket`     | A local socket outside the run: an SSH agent, Docker, a desktop bus.                                                            |

The run's folders are writable: the cwd (the snapshot or worktree), the run's own folder, and the repository's git directory when the cwd is a worktree. Node's install, the PATH folders and corepack's cache under the home stay readable.

## Declaring hosts

A run declares hosts in the egress policy's grammar (sandbox-egress.md): `api.example.com`, `*.example.com`, `:port`. The default is none. A declared host is reached through the run's proxy (`HTTP(S)_PROXY`, with `NODE_USE_ENV_PROXY=1` for Node's own `fetch`), which also refuses private addresses whatever the list says. A host outside the grammar (an address, a bare word) refuses the run rather than widening it.

## Two strengths

- **Namespace** (Linux with unprivileged user namespaces and bubblewrap): every program in the run, not only Node, is held. There is no route out but the proxy, the home is an empty folder (what lands there is reported as a breach), the filesystem is read-only outside the run's folders, and /tmp is the run's own.
- **Environment** (macOS, Windows, a kernel that refuses user namespaces): the environment, the shims, the proxy and the Node guard. A program that is not Node and ignores the proxy variables is not held, and the report's last line says which strength the run had.

A run in a project's container sandbox is already held by the sandbox (no network but its egress proxy, its own filesystem); this profile is for runs on the host itself: local mode, a worker, the merge gate.

## The fakes

`tests/support/hermetic/index.ts`:

- `fakeBrowser()`: in this process, a spawn of an opener answers with a process that exits 0 and records the target; for child processes, recording shims go first on PATH and in BROWSER. `opened()` lists both, so a test says "the link was printed, never opened" (`[]`).
- `tempHome()`: HOME, the profile variables and the XDG folders point at a fresh folder until `restore()`.
- `declaredHost(handler)`: a stand-in for an outside service, on loopback.

The screenshot tools' tests (`tests/node/agent-runtime/tools/screenshots/`) use them; the CLI's pairing test that used all
three is archived with `cuck login` (`archive/server-mode`).

## Wiring

`hermeticExecutor` is composition, not a change to the test-job service: `new TestJobService({ …, executor: hermeticExecutor(toolHostExecutor()) })`, with `hosts` reading what a run declares.

## Proof

`node scripts/verify/hermetic-runs.ts` (through `heavy --mem 6`), in both strengths, through the real background-test path (the Node tool host's `test.run`, wrapped):

- a planted test that opens a browser, writes to the real home and fetches an undeclared host (swallowing every error, so it would pass on its own) fails, with all three breaches named and attributed to it; the same for a vitest test ("suite › case");
- the same work on the fakes passes with no breach;
- nothing reached the stand-in desktop or home, and the test saw no DISPLAY, agent, token or real BROWSER;
- in a namespace, a shell and a raw TCP connection with no guard cannot read the home, write to it or get out;
- the CLI pairing test passes hermetically.

Mutants, each caught: the browser environment not stripped, HOME left real, the allow list open by default, a breach reported as a warning, no namespace. The pure parts: `runner/src/hermetic/hermetic.test.ts`.
