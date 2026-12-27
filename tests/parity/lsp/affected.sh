#!/bin/bash
# Lane cc76's affected tests: what its edits outside its own folders can reach (the loop, the Code profile's folders,
# the tool-host protocol and dispatcher), by the suites that cover them.
set -u -o pipefail
cd "$(dirname "$0")/../../.."
[ -d "$HOME/.nvm/versions/node/v24.18.1/bin" ] && export PATH="$HOME/.nvm/versions/node/v24.18.1/bin:$PATH"
VITEST_MAX_WORKERS="${RQ_THREADS:-4}" pnpm exec vitest run --project node --project unit  \
  tests/unit/agent-runtime tests/node/agent-runtime packages/agent-runtime packages/cli packages/tool-host  \
  2>&1 | tail -80
