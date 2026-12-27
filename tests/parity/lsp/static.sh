#!/bin/bash
# Lane cc76's static checks on the files it touched: types (the whole build), ESLint and Prettier.
set -u
cd "$(dirname "$0")/../../.."
[ -d "$HOME/.nvm/versions/node/v24.18.1/bin" ] && export PATH="$HOME/.nvm/versions/node/v24.18.1/bin:$PATH"
status=0
step() { echo "== $*"; "$@" || { echo "FAILED: $*"; status=1; }; }
FILES="packages/tool-host/src/lsp packages/tool-host/src/protocol packages/tool-host/src/host packages/tool-host/src/node/index.ts packages/tool-host/conformance packages/agent-runtime/src/tools/lsp packages/agent-runtime/src/loop.ts packages/agent-runtime/src/tools/folders.ts packages/agent-runtime/src/profiles/code.ts tests/parity/lsp"
step env NODE_OPTIONS=--max-old-space-size=11000 pnpm exec tsc -b
step pnpm exec eslint $FILES
step pnpm exec prettier --check $FILES docs/architecture/language-servers.md docs/architecture/README.md vitest.config.ts tsconfig.node.json
step pnpm check:docs
step pnpm brand:check
echo "static: exit $status"
exit $status
