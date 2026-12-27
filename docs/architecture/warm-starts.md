# Warm starts and remembered setup

How a coding project's sandbox starts in seconds with what it needs already installed (ledger A3.18, DESIGN § Harness ideas 14), and how what an agent installs becomes part of that (A2.8, DESIGN § One agent runtime › tool tiers: "remembered setup"). Each project has a **warm image**: its base image plus its devcontainer's setup, its remembered installs and what its manifests install, built once and reused by every sandbox the project makes until one of those inputs changes.

## The pieces

| Where                             | What                                                                                                                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runner/src/warm/key.ts`          | The **warm key**: a hash of the base image, the devcontainer file, the remembered setup, every manifest's hash and the recipe version. **Not** the network mode: a sandbox remade because its network was turned on or off keeps its warm image.            |
| `runner/src/warm/manifests.ts`    | The manifests. `requirements.txt` and `package.json` + `package-lock.json` are **installed** into the image (pip into its site-packages, `npm ci --ignore-scripts` into `/opt/cc-warm/node`, on `NODE_PATH`); the other lockfiles are **keyed** only.       |
| `runner/src/warm/files.ts`        | Reading the project's own files from the runner side: no symlink anywhere on the path, still inside the folder after `realpath`, `O_NOFOLLOW`, at most 4 MiB. A refused file reads as absent and is named in the status.                                    |
| `runner/src/warm/devcontainer.ts` | An imported `.devcontainer/devcontainer.json` (or `.devcontainer.json`), JSONC. Honoured: `image` (pinned by digest and already on the runner), `containerEnv` / `remoteEnv` (literal values; never `PATH`, `HOME` or a proxy variable), `onCreateCommand`. |
| `runner/src/warm/setup.ts`        | The **remembered setup**: steps of `{ manager, packages }` (npm, pip, apt, cargo), never a command; the runner composes every argv. Kept as a label on the project's warm image, so what it installed and the image it starts from cannot disagree.         |
| `runner/src/warm/build.ts`        | The **warm build** (A2.8's runner build job): a build container, then `commit`. Root on a writable file system with only the package managers' capabilities, no mount at all (manifests go in through the archive endpoint), the project's egress network.  |
| `runner/src/warm/warm.ts`         | `WarmStarts`: choosing the image for a new sandbox, recording each start (hit and milliseconds), single-flight background builds, a live install and the rebuild after it, the status.                                                                      |
| `runner/src/warm/image-engine.ts` | The image half of the engine API (inspect, list by label, commit, remove, put an archive), apart from the sandbox's own client.                                                                                                                             |
| `runner/src/runner.ts`            | `ensureSandbox` asks for the warm image before it creates a sandbox, remakes a stopped one whose image is out of date, and answers `warm: { hit, ms, key }`. The `install` and `warmStatus` ops.                                                            |
| `server/features/sandboxes/`      | `SandboxService.install`, `warmStatus` and `lastWarmStart`; `installs.ts` is the agent's `InstallAccess` over them (the session wiring passes it as an extra tool set).                                                                                     |

## A start

1. A new sandbox: the runner reads the project's manifests and devcontainer and the remembered setup from its newest warm image, and computes the key.
2. An image for that key: an **exact** hit, the sandbox starts from it. None, but an older one: **stale**, the sandbox starts from the older one. None at all: **base**, the profile's own image (or the devcontainer's).
3. Anything but an exact hit with something to build starts the build in the background once the sandbox is up. A session never waits on a build.
4. A **stopped** sandbox whose key moved: started as it is (**resumed**) and the build begins; once the image is ready, the sandbox's next start remakes it from it (the folder stays).
5. Every start is recorded: `{ hit, ms, at, key }` on the runner's status and on the server (`lastWarmStart`).

## A live install (A2.8)

The agent's `install_packages` reaches the runner's `install` op, for a running sandbox whose project's network is on (Package registries, or a list that allows the registry):

- **npm** and **pip** run in the RUNNING sandbox through its egress proxy, where they can land (npm into `/work/node_modules`, pip into the user site under `/tmp`). **apt** and **cargo** need the root file system: they go to the image only, and the answer says so.
- The step is remembered and the project's warm image rebuilt with it before the answer, through the same proxy, under the same policy: every download of the build is decided and logged like the sandbox's own. The next sandbox, even one with its network off, starts with the package.
- Without a network nothing is opened: the install is refused with what to turn on, and a build that has something to download waits as `needs_network`.

## Rules

- The runner pulls nothing a project names. A devcontainer `image` must be pinned by digest and already on the runner; otherwise the profile's image is used and the reason is in the status.
- A Dockerfile build, features, `postCreateCommand` and the other lifecycle commands, users, ports, mounts and run arguments are not honoured; each is listed in the status with why.
- A project keeps its two newest warm images; older ones are removed after a build.
- The build container never sees the project folder, never gets a proxy variable baked into the image, and is always removed.

## Proof

`node scripts/verify/warm-starts.ts` (through `heavy --mem 4` on a machine with Docker, `cc-sandbox-node:24` and `python:3.12-alpine`, and the internet): four claims from inside real sandboxes through the real runner, relay and egress proxy, each with a mutant that must be caught:

- **warm-hit**: the first start is `base` (the package missing, a negative control), the second an `exact` hit with its time recorded and the package there. Mutant: a cache that is never read.
- **manifest-rebuild**: a changed `requirements.txt` gives a new key, the image is rebuilt, and the stopped sandbox is remade from it. Mutant: a key that ignores the manifests.
- **devcontainer**: a JSONC devcontainer's pinned Python image (under a Node profile), its env and its `onCreateCommand` are in the sandbox; `PATH` is not taken; the ignored fields are named. Mutant: the devcontainer never read.
- **live-install** (A2.8): pip in a running sandbox through the proxy lands at once, is remembered, the image is rebuilt with its downloads in the proxy log, and a new sandbox with `NetworkMode none` imports the package from the image. Mutant: the build on a direct bridge network without the proxy.
