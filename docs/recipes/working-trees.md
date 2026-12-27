# Working trees on the hub and on your devices

A project's **canonical repository** (its folder under the engine's projects root: the share, or wherever
`PROJECTS_ROOT` points) keeps the main branch. Everything an agent or a person works in is a **working tree** of it,
in one registry: on the hub under `WORKTREES_ROOT` (a local disk), or on a paired device (your own computer, a build
box) cloned from a git bundle. You can see every tree on every device and wipe them from one place; the canonical
repository is never wiped. How it works: [machines › Working trees](../architecture/machines.md#working-trees-devices-d1d6).

## Steps: using it

1. **Pair the device** as a worker (`cuck worker pair <code> --hub <url>`, then `cuck worker run --root <folder>`). Its
   trees go into `<first root>/<data folder>/trees` unless `--trees <folder>` names another. Nothing else to set up:
   the worker announces the tree frames and reports its trees on every connect. An AutoHUB agent's BUILT-IN worker
   (the Rust tool host, paired through the linked hub) keeps its trees in `<agent data>/code-worker/work/trees` and
   takes its local-input sources from this app (`setDeviceInputSource`), never from a file on the device; it refuses a
   source in a system or credential folder whatever was saved here
   ([devices and credentials](../architecture/devices-and-credentials.md#hub-linked-workers-built-in-workers-in-autohub-agents-2026-11-21)).
2. **List** a project's trees from its folder: `cuck tree list` (the canonical repository first, then each tree with
   its device, branch, ahead/behind, uncommitted files and folder). One device's trees, every project you can see:
   `cuck tree list --device <machine id>` (`--device hub` for the hub).
3. **Make one** on a device: `POST /v1/code/projects/:projectId/worktrees` with `{ machineId, branch }` (the device must
   be connected; the branch is made from `base`, default the main branch, when it does not exist). On the hub,
   `machineId: null`; lanes, task branches, best-of-N attempts, crews and test snapshots make theirs themselves.
4. **Bring main's new commits in:** `cuck tree sync <tree>` (an incremental bundle; the tree's branch moves forward
   when it is clean and has no commits of its own, otherwise the commits wait under `refs/cuck/canonical/main`).
5. **Bring the work back:** `cuck tree push <tree>` collects the tree's branch into the canonical repository through
   the collect rules (only commits on top, Conventional Commits, the secret scan); `--wip` also commits its uncommitted
   files on `wip/<device>/<branch>` and collects that instead, leaving the tree as it was.
6. **Wipe:** `cuck tree wipe <tree>`, every tree of the project `cuck tree wipe --all`, every tree on a device
   `cuck tree wipe --device <id>`. A tree holding work (uncommitted files, commits the canonical repository lacks) is
   answered "needs a choice" until you add `--save` (its work collected to `wip/<device>/<branch>`, or
   `wip/<device>-2/<branch>` and on when an earlier save holds that name, then wiped) or
   `--discard`. An offline device's wipe waits and runs when it next connects (`cuck tree list --device <id>` shows
   how many wait).
7. **On a share** (apphost's TrueNAS): the serve image's git trusts the projects root and the worktrees root
   (`docker/serve/git-shim.sh`, `SERVE_GIT_TRUSTED_ROOTS`); `docs/design/deploy/apphost/verify.sh` checks a working
   tree under `/data/worktrees` runs git.

## Steps: changing how it works (code)

1. **A new kind of hub tree** (another caller of `CuckGitService.addWorktree`): pass its `purpose`
   (`WORKING_TREE_PURPOSES`), or `transient: true` for a tree made and removed at once. The registry records it through
   the hook the machines module plugs into the lanes workspace (`server/features/machines/trees/hub.ts`).
2. **A new device operation:** a frame in `packages/tool-host/src/protocol/worker-trees.ts` (negotiated in
   `FRAME_SINCE`), its handler in `packages/cli/src/worker/trees.ts` (it finds a tree by its `cuck.tree` config only,
   never by a path the hub names), the hub's side in `server/features/machines/trees/devices.ts`, and, if it must wait
   for an offline device, a `kind` of `device_operations` run by `runQueue` (`server/features/machines/trees/wipe.ts`).
3. **The routes** are in `server/features/machines/trees/routes.ts` (all `db: 'system'`); a contract change needs
   `pnpm contract:openapi`.

## Tests to add

- A hub or device behaviour: a case in `server/features/machines/verify-device-trees.test.ts` (the real server, an
  in-process paired worker, real git), and a mutant for it in `server/features/machines/verify-device-trees-mutants.sh`
  that the case catches.
- The shim: `tests/node/serve-git-shim.test.ts` (ownership simulated with `GIT_TEST_ASSUME_DIFFERENT_OWNER`).
- The tables' rules: `server/features/machines/worktrees-schema.test.ts`.

**Done when:** `pnpm verify` is green, the proof passes and `verify-device-trees-mutants.sh` reports every mutant
caught.
