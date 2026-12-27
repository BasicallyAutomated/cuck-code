#!/usr/bin/env bash
# The mutants of server/features/sessions/verify-claude-code-parent.test.ts: each one must make it fail. The files are
# restored after each run, whatever happens. Run from the repository root, through the memory gate (heavy).
#   1. member-crewed: a crew member's run gets a crew of its own, so it is lent the worker tools (a run without a crew
#      of its own must get none).
#   2. no-pointer: the parent-by-request pointer is never appended to the run's system prompt.
#   3. no-resolver: the crews' subagent tools are built without the hosting's worker resolver (no `model`, no
#      `message_subagent`).
#   4. on-the-account: a named worker runs as Claude Code on the project's account, not on this app's agent.
#   5. worker-directs: a worker its parent named is offered (and may call) the tools that direct workers.
#   6. no-person-frontier: the person's own words never open Frontier's `person` way in.
#   7. no-parent-model: the Claude Code parent's model never reaches the crew (no parent-alone estimate).
#   8. no-request-line: a person's plain request for a worker gets no line to load the procedure (`use_skill`).
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/sessions/verify-claude-code-parent.test.ts
LOGS=${TMPDIR:-/tmp}
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"$LOGS/claude-parent-mutant-$1.log" 2>&1; }
caught=0
mutate() { # name, file, old, new
  local name=$1 file=$2
  cp "$file" "$file.orig"
  OLD="$3" NEW="$4" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
  if run "$name"; then echo "MUTANT SURVIVED: $name (log $LOGS/claude-parent-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate member-crewed server/features/sessions/service.ts \
  "    let crew: CrewWiring | null = null;
    if (request.reply) {" \
  "    let crew: CrewWiring | null = null;
    if (request.reply || !request.reply) {"
mutate no-pointer server/features/sessions/service.ts \
  "prompt: claudeParentPrompt(lent.tools.map((tool) => tool.name))," \
  "prompt: null,"
mutate no-resolver server/features/sessions/service.ts \
  "workerToolsFor(services, principal, root.projectId, request.task)," \
  "null,"
mutate on-the-account server/features/sessions/crew-on-claude-code.ts \
  "if (parentDecides(subagent.subagent)) return inner.runTurn(sessionId, input, io, signal);" \
  "if (parentDecides(null)) return inner.runTurn(sessionId, input, io, signal);"
mutate worker-directs packages/agent-runtime/src/subagents/tools.ts \
  "boolean => !parentDecides(session.subagent);" \
  "boolean => !parentDecides(null);"
mutate no-person-frontier server/features/sessions/worker-models.ts \
  "personFrontier: ({ asked }) => personAskedFor(personText, asked)," \
  "personFrontier: () => false,"
mutate no-parent-model server/features/sessions/service.ts \
  "...(request.parentModel === undefined ? {} : { parentModelId: request.parentModel })," \
  "...{},"
mutate no-request-line server/features/sessions/claude-parent.ts \
  "  const found = askedOf(content);
  if (found === null) return null;" \
  "  const found = askedOf(content);
  if (found === null || found !== null) return null;"
echo "mutants caught: $caught/8"
[ "$caught" -eq 8 ]
