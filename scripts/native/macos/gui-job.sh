#!/bin/bash
# Runs one command inside the logged-in GUI (Aqua) session as a one-shot LaunchAgent, waits for it and returns its
# exit status. An SSH session has no window server; a job bootstrapped into gui/<uid> does. Part of the macOS
# verification harness (scripts/native/macos/run.sh). Portable bash 3.2 (macOS /bin/bash).
#
#   gui-job.sh LABEL WORKDIR LOG [KEY=VALUE ...] -- PROGRAM [ARGS...]
#
# PROGRAM is the job's own process. That matters for privacy permissions: macOS attributes what the job's
# children do (posting events, the microphone) to it, so the Accessibility permission real input needs is the
# one of PROGRAM (run.sh starts WebdriverIO with `node` as PROGRAM for that reason). The plist lives next to LOG
# and is booted out afterwards; nothing is installed in ~/Library/LaunchAgents.
set -euo pipefail

label=$1 workdir=$2 log=$3
shift 3
plist="${log%.log}.plist"
domain="gui/$(id -u)"
rm -f "$plist" "$log"
# The plist is written as JSON by node and converted by plutil, so every argument and value passes verbatim
# (PlistBuddy's command syntax would eat quotes).
node -e '
  const [label, workdir, log, ...rest] = process.argv.slice(1);
  const split = rest.indexOf("--");
  if (split < 0 || split === rest.length - 1) {
    console.error("usage: gui-job.sh LABEL WORKDIR LOG [KEY=VALUE ...] -- PROGRAM [ARGS...]");
    process.exit(2);
  }
  const env = { HOME: process.env.HOME, PATH: process.env.PATH };
  for (const pair of rest.slice(0, split)) env[pair.slice(0, pair.indexOf("="))] = pair.slice(pair.indexOf("=") + 1);
  process.stdout.write(JSON.stringify({
    Label: label, RunAtLoad: true, ProcessType: "Interactive", WorkingDirectory: workdir,
    StandardOutPath: log, StandardErrorPath: log, EnvironmentVariables: env, ProgramArguments: rest.slice(split + 1),
  }));
' "$label" "$workdir" "$log" "$@" >"$plist" || exit 2
plutil -convert xml1 "$plist"

launchctl bootout "$domain/$label" >/dev/null 2>&1 || true
launchctl bootstrap "$domain" "$plist"
# No KeepAlive: launchd runs the job once and keeps it loaded with its last exit status.
state=running
while [ "$state" = running ]; do
  sleep 2
  state=$(launchctl print "$domain/$label" 2>/dev/null | awk -F' = ' '/^\tstate = /{print $2; exit}')
done
status=$(launchctl print "$domain/$label" 2>/dev/null | awk -F' = ' '/last exit code = /{print $2; exit}')
launchctl bootout "$domain/$label" >/dev/null 2>&1 || true
cat "$log" 2>/dev/null || true
echo "gui-job: $label exited with ${status:-unknown}" >&2
[ "$status" = 0 ]
