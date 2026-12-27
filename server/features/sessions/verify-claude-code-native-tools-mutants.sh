#!/usr/bin/env bash
# The mutants of server/features/sessions/verify-claude-code-native-tools.test.ts: each one must make it fail. The
# files are restored after each run, whatever happens. Run from the repository root, through the memory gate (heavy).
#   1. old-list: the run is lent the old list again (the machines tools only, beside the /mcp tools).
#   2. own-folders-lent: Claude Code's own folders (files, shell, git, web, todo, notebooks, images) are lent too.
#   3. asked-twice: a tool that gates itself is not pre-allowed, so Claude Code would ask about it a second time.
#   4. no-card: the gate's question is answered "allow" without a card (an action runs unasked).
#   5. image-as-text: a tool's picture is answered inside the text, not as an image block.
#   6. screen-ungated: `screen: true` is left to the tool host's gate, which never sees it (captured with no card).
#   7. crew-unasked: a crew member's actions are answered "allow" without a card.
#   8. reviewer-on: the run's runtime gets a reviewer model (Auto would ask it, and bill the API pools).
#   9. taken-ignored: the /mcp names are not kept out of the lent ones (a tool lent twice).
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/sessions/verify-claude-code-native-tools.test.ts
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"/tmp/claude-native-tools-mutant-$1.log" 2>&1; }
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
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/claude-native-tools-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate old-list server/features/sessions/on-claude-code.ts \
  "const tools = [...mcp, ...native.tools];" \
  "const tools = [...mcp, ...native.tools.filter((tool) => tool.name === 'list_machines' || tool.name === 'run_on_machine')];"
mutate own-folders-lent server/features/sessions/engine-run-tools.ts \
  "!own(CLAUDE_CODE_DOES_ITSELF, tool.folder) &&" \
  "true &&"
mutate asked-twice server/features/engines/tools-bridge.ts \
  ".filter((tool) => tool.readOnly || tool.gatesItself === true)" \
  ".filter((tool) => tool.readOnly)"
mutate no-card server/features/sessions/engine-run-tools.ts \
  "if (gate.ask !== null) return gate.ask(action, escalation === NO_REVIEWER ? null : escalation, signal);" \
  "if (gate.ask !== null) return Promise.resolve('allow_once');"
mutate image-as-text server/features/sessions/engine-run-tools.ts \
  "if (image === null) return { ok: true, value: outcome.value };" \
  "if (image !== undefined) return { ok: true, value: outcome.value };"
mutate screen-ungated packages/agent-runtime/src/tools/screenshots/index.ts \
  "gatedByOf: (args) => (args.screen === true ? 'runtime' : 'host')," \
  "gatedByOf: () => 'host',"
mutate crew-unasked server/features/sessions/crew-on-claude-code.ts \
  'ask: runAsker(services, runKey, root.id, filing, sink, `asked by ${subagent.title}`),' \
  "ask: () => Promise.resolve('allow_once'),"
mutate reviewer-on server/features/sessions/service.ts \
  "const built = buildRuntime(services, principal, host, { lanes, crew, tests, harness, reviewer: false });" \
  "const built = buildRuntime(services, principal, host, { lanes, crew, tests, harness, reviewer: true });"
mutate taken-ignored server/features/sessions/engine-run-tools.ts \
  "!taken.has(tool.name)," \
  "taken.size >= 0,"
echo "mutants caught: $caught/9"
[ "$caught" -eq 9 ]
