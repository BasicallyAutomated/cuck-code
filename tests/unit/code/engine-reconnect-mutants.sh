#!/usr/bin/env bash
# Negative control for tests/unit/code/engine-reconnect.test.tsx: with the poll switched off the test must fail.
# Run from the repository root through the memory gate.
set -u
cd "$(dirname "$0")/../../.."
f=src/app/server-access/engine-reconnect.ts
cp "$f" "$f.orig"
sed -i 's/^    poll(0);$/    \/\/ no poll/' "$f"
if pnpm exec vitest run tests/unit/code/engine-reconnect.test.tsx >/tmp/engine-reconnect-mutant.log 2>&1; then echo "MUTANT SURVIVED: no-poll"; r=1; else echo "caught: no-poll"; r=0; fi
mv "$f.orig" "$f"
exit $r
