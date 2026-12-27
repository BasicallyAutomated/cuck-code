#!/usr/bin/env bash
# L.23's mutants: each one must make server/features/swarm/verify-lan-swarm.test.ts fail. The files are restored
# after each run, whatever happens. Run from the repository root, through the memory gate (heavy or rq).
#   1. pairing-skipped: the serving instance pairs a peer without claiming its one-time code.
#   2. ceiling-ignored: the serving instance opens any session a peer asks for, whatever its ceiling for that peer.
#   3. beacon-every-interface: beacons go out to every interface's network (a Docker bridge included), and beacons
#      from any network are heard.
set -u
cd "$(dirname "$0")/../../.."
TEST=server/features/swarm/verify-lan-swarm.test.ts
run() { SERVER_TEST_POSTGRES=off pnpm exec vitest run --project server "$TEST" >"/tmp/lan-swarm-mutant-$1.log" 2>&1; }
caught=0
mutate() { # name, file, then pairs of old/new
  local name=$1 file=$2
  shift 2
  cp "$file" "$file.orig"
  while [ "$#" -ge 2 ]; do
    if OLD="$1" NEW="$2" python3 - "$file" <<'PY'
import os, sys
p = sys.argv[1]; s = open(p).read(); old = os.environ['OLD']; new = os.environ['NEW']
assert s.count(old) == 1, f'mutant anchor not found once in {p}'
open(p, 'w').write(s.replace(old, new))
PY
    then :; else echo "ANCHOR MISSING: $name (the file is not what the mutant expects)"; mv "$file.orig" "$file"; exit 2; fi
    shift 2
  done
  if run "$name"; then echo "MUTANT SURVIVED: $name (log /tmp/lan-swarm-mutant-$name.log)"; else echo "caught: $name"; caught=$((caught + 1)); fi
  mv "$file.orig" "$file"
}
mutate pairing-skipped server/features/swarm/peers.ts \
  "      if (claimed === undefined) return { ok: false, reason: 'bad_code' } as const;" \
  "      void claimed;"
mutate ceiling-ignored server/features/swarm/peers.ts \
  "  if (ceiling === 'none') return false;" \
  "  if (ceiling !== placement) return true;"
mutate beacon-every-interface server/features/swarm/beacon.ts \
  "      if (network === null || network !== iface.network) continue;" \
  "      if (network === null) continue;" \
  "const heardOn = (iface: SwarmInterface, source: string): boolean => inNetwork(source, iface.network);" \
  "const heardOn = (iface: SwarmInterface, source: string): boolean => iface.address !== source || inNetwork(source, iface.network);"
echo "mutants caught: $caught/3"
[ "$caught" -eq 3 ]
