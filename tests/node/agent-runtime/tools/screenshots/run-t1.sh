#!/usr/bin/env bash
# T1 for A2c.2: screenshot_page against the real digest-pinned browser image (needs Docker). Run through rq, not directly.
set -euo pipefail
export PATH="$HOME/.nvm/versions/node/v24.18.1/bin:$PATH"
cd "$(dirname "$0")/../../../../.."
# The catalogue's playwright-1.55 entry names repository@digest; the host holds that image under its platform digest.
REF=$(node -e "const s=require('fs').readFileSync('runner/src/images/catalogue.ts','utf8');const b=s.slice(s.indexOf(\"id: 'playwright-1.55'\"));console.log(b.match(/repository: '([^']+)'/)[1]+'@'+b.match(/digest: '(sha256:[0-9a-f]+)'/)[1])")
if ! docker image inspect "$REF" >/dev/null 2>&1; then
  # fall back to whichever local mcr playwright image exists (the digest the node holds), and say so
  REF=$(docker images --digests --format '{{.Repository}}@{{.Digest}}' | grep '^mcr.microsoft.com/playwright@' | head -1)
  echo "note: pinned digest not present locally, using $REF" >&2
fi
CC_BROWSER_IMAGE="$REF" pnpm exec vitest run --project node tests/node/agent-runtime/tools/screenshots
