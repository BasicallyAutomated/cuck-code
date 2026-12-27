#!/bin/bash
# Starts `serve` in local mode, set explicitly here. The env contract is docker/serve/README.md.
# The start-up password (SERVE_PASSWORD / SERVE_PASSWORD_FILE) seeds the page's password; SERVE_PASSWORD_RESET=1 resets it.
set -euo pipefail

prefix="$(cat /app/env-prefix)"
data="${SERVE_DATA_DIR:-/data}"

# The brand's own variable names (the prefix is baked in at build time, so no brand name is spelled in this tree).
export "${prefix}_APP_DIR=$data"
export "${prefix}_ENGINE_ROOT=/app/engine/server"
export "${prefix}_WEB_ROOT=/app/web"

# Local mode, explicitly: the secret in a 0600 file (a container has no keychain), the page on every address.
export LAN_WEB_ROOT=/app/web
export LAN_BIND="${SERVE_BIND:-0.0.0.0}"
export LOCAL_VAULT_STORE=file
# The agent's commands in bubblewrap (each session picks sandboxed, sandboxed with the network, or free). It needs the
# container to allow user namespaces (docs/design/deploy/apphost: AppArmor + seccomp + unmasked /proc); a container
# that does not runs them directly, and the log says so. LOCAL_SANDBOX=off turns it off here.
export LOCAL_SANDBOX="${LOCAL_SANDBOX:-on}"

# `entrypoint.sh cli <subcommand>`: the serve subcommands against the RUNNING engine, with the same folder settings, e.g.
# `docker exec -i <container> /app/entrypoint.sh cli password < new-password.txt` (kept across restarts).
if [ "${1:-}" = "cli" ]; then
  shift
  exec node --import /app/register.ts /app/cli/cli.js serve "$@"
fi

password=""
if [ -n "${SERVE_PASSWORD_FILE:-}" ]; then
  [ -r "$SERVE_PASSWORD_FILE" ] || { echo "SERVE_PASSWORD_FILE is not readable: $SERVE_PASSWORD_FILE" >&2; exit 2; }
  password="$(head -n 1 "$SERVE_PASSWORD_FILE")"
elif [ -n "${SERVE_PASSWORD:-}" ]; then
  password="$SERVE_PASSWORD"
fi
unset SERVE_PASSWORD

args=(--import /app/register.ts /app/cli/cli.js serve --lan --web-root /app/web)
# The start-up password only SEEDS the page's password: one changed in the app (`cli password` above, or Settings ›
# Network in a desktop app on this engine) is kept at every later start. SERVE_PASSWORD_RESET=1 replaces the stored
# one with this start-up choice (a forgotten password).
case "${SERVE_PASSWORD_RESET:-}" in
  1 | true | yes)
    args+=(--reset-password)
    echo "SERVE_PASSWORD_RESET is set: the stored page password is replaced by the start-up one. Unset it after this start." >&2
    ;;
  "" | 0 | false | no) ;;
  *) echo "SERVE_PASSWORD_RESET must be 1 or unset, not: $SERVE_PASSWORD_RESET" >&2; exit 2 ;;
esac
if [ -n "$password" ]; then
  # The password travels on stdin only, never on a command line.
  exec node "${args[@]}" --password-stdin < <(printf '%s' "$password")
fi
echo "WARNING: no start-up password (SERVE_PASSWORD or SERVE_PASSWORD_FILE): unless one was set in Settings › Network, anyone who can reach this port can use it." >&2
exec node "${args[@]}" --no-password
