#!/usr/bin/env bash
# The SSH machines' mutants (docs/architecture/ssh-machines.md § Proofs): each one must make the real-sshd suites
# fail. The files are restored after each run, whatever happens. Run from the repository root, through the memory gate
# (heavy or rq), on a machine with sshd and ssh-keygen.
#   1. any-host-key: the verifier accepts whatever key the machine presents (the pin not enforced).
#   2. confinement-off: a path that resolves outside the folder is not refused.
#   3. no-group-kill: a cancel or timeout sends no kill to the command's process group.
#   4. credential-echoed: the stored credential, opened, is answered in the machine's view (as its public key).
#   5. past-the-ceiling: a lease above the machine's ceiling is not refused.
#   6. switch-untested: Replace key saves a new credential whose test failed (the old one not kept).
#   7. old-key-kept: removing the replaced key leaves its line in authorized_keys (and says it removed it).
# ONLY="name …" runs just those.
set -u
cd "$(dirname "$0")/../../../.."
HOST=server/features/machines/ssh/ssh-host.real.test.ts
E2E=server/features/machines/ssh/verify-ssh-machines.real.test.ts
run() { pnpm exec vitest run --project server "$2" >"/tmp/ssh-machines-mutant-$1.log" 2>&1; }
caught=0
total=0
mutate() { # name, test, file, old, new
  local name=$1 test=$2 file=$3 old=$4 new=$5
  if [ -n "${ONLY:-}" ] && [[ " $ONLY " != *" $name "* ]]; then return; fi
  total=$((total + 1))
  cp "$file" "$file.orig"
  OLD="$old" NEW="$new" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  if run "$name" "$test"; then echo "MUTANT SURVIVED: $name (log /tmp/ssh-machines-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate any-host-key "$HOST" server/features/machines/ssh/connection.ts \
  "      const matches = key.equals(pinned);" \
  "      const matches = key.length > 0;"
mutate confinement-off "$HOST" server/features/machines/ssh/fs.ts \
  "      if (!this.#inside(abs)) throw new ToolFailure('outside_root', 'the path resolves outside the project root');" \
  "      if (abs === '') throw new ToolFailure('outside_root', 'the path resolves outside the project root');"
mutate no-group-kill "$HOST" server/features/machines/ssh/processes.ts \
  "    if (script !== null) void connection.run(script).catch(() => undefined);" \
  "    if (script === '') void connection.run(script).catch(() => undefined);"
mutate credential-echoed "$E2E" server/features/machines/ssh/service.ts \
  "    if (record.authKind !== 'secret' || row.credential_sealed === null) return record;" \
  "    if (row.credential_sealed !== null) return { ...record, publicKey: this.#options.open(machineId, row.credential_sealed) };"
mutate past-the-ceiling "$E2E" server/features/machines/service.ts \
  "    if (!atLeast(resolution.level, request.level))" \
  "    if (resolution.level === 'none')"
mutate switch-untested "$E2E" server/features/machines/ssh/service.ts \
  "    if (!result.ok) throw probeRefusal(result.problem ?? 'unreachable', draft.folder);" \
  "    if (!result.ok && patch.credential === undefined) throw probeRefusal(result.problem ?? 'unreachable', draft.folder);"
mutate old-key-kept "$E2E" server/features/machines/ssh/service.ts \
  "{ d = 0; for (i = 1; i <= NF; i++) if (\$i == b) d = 1 } !d" \
  "{ d = 0; for (i = 1; i <= NF; i++) if (\$i == \"\") d = 1 } !d"
echo "mutants caught: $caught/$total"
[ "$caught" -eq "$total" ]
