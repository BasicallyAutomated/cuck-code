#!/usr/bin/env bash
# Devices D2–D6's mutants: each one must make server/features/machines/verify-device-trees.test.ts fail. The files
# are restored after each run, whatever happens. Run from anywhere, through the memory gate (heavy).
#   1. cuck-tree-unchecked: the device deletes a folder whose git config names no tree (a lane clone it never made as one).
#   2. queue-dropped-on-disconnect: a wipe cut off by a dropped connection is cancelled instead of put back in the queue.
#   3. hub-trees-in-project: the hub makes its trees in the project's own folder again (not WORKTREES_ROOT).
#   4. dirty-wipe-allowed: the device wipes a tree with uncommitted files without being told to discard.
#   5. save-trusts-stale-counts: a save skips the push when the registry's (stale) counts say clean, and discards.
#   6. wipe-not-durable: a wipe sent to a connected device is no queue row while it runs (wipe.ts before the fix).
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/machines/verify-device-trees.test.ts
LOGS="${TMPDIR:-/tmp}"
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"$LOGS/device-trees-mutant-$1.log" 2>&1; }
caught=0
mutate() { # name, file, old, new
  local name=$1 file=$2 old=$3 new=$4
  cp "$file" "$file.orig"
  OLD="$old" NEW="$new" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  if run "$name"; then echo "MUTANT SURVIVED: $name (log $LOGS/device-trees-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate cuck-tree-unchecked packages/cli/src/worker/trees.ts \
  "    for (const entry of await this.#folders()) if (entry.treeId === treeId) return entry.folder;" \
  "    for (const entry of await this.#folders()) if (entry.treeId === treeId || entry.treeId === null) return entry.folder;"
mutate queue-dropped-on-disconnect server/features/machines/trees/wipe.ts \
  "    await setOperation(ctx.db, op.id, { status: 'queued', attempts: op.attempts + 1 });
    await patchTree(ctx.db, row.id, { status: 'wipe_queued' });" \
  "    await setOperation(ctx.db, op.id, { status: 'cancelled' });
    await patchTree(ctx.db, row.id, { status: 'active' });"
mutate hub-trees-in-project server/features/lanes/workspace.ts \
  "      worktreesDir: hubTreesDirOf(this.#services.config.WORKTREES_ROOT, project.id)," \
  "      worktreesDir: path.join(project.dir, worktreesDirOf(this.#services.config.PROJECT_FOLDER)),"
mutate dirty-wipe-allowed packages/cli/src/worker/trees.ts \
  "      if (!order.discard && now.dirtyFiles > 0)" \
  "      if (!order.discard && now.dirtyFiles > 1000)"
mutate save-trusts-stale-counts server/features/machines/trees/wipe.ts \
  "      const saved = await saveBeforeWipe(ctx, project, row, actorId);" \
  "      const saved = treeHoldsWork({ dirtyFiles: row.dirty_files, ahead: row.ahead }) ? await saveBeforeWipe(ctx, project, row, actorId) : { savedTo: null, head: null, savedFiles: true };"
mutate wipe-not-durable server/features/machines/trees/wipe.ts \
  "    const operation = op ?? (await queueWipe(ctx.db, { machineId, treeId: row.id, mode, by: actorId }));" \
  "    const operation = op ?? ({ id: crypto.randomUUID(), attempts: 0, transient: true } as unknown as OperationRow);"
echo "mutants caught: $caught/6"
[ "$caught" -eq 6 ]
