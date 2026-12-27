#!/bin/bash
# git, as the serve image installs it (/usr/local/bin/git, ahead of /usr/bin/git): the same git, plus one decision.
#
# When the projects root is a network share that shows every file as one owner who is not this user (an NFS export
# that squashes or maps all access to one account), git's ownership check refuses every repository in it ("detected
# dubious ownership"), and New project, checkpoints, lanes and an agent's own `git status` all fail. There, the
# ownership of a file says nothing about who wrote it, so this trusts the repositories UNDER THE TRUSTED ROOTS
# (`-c safe.directory=*` for a command whose working directory, after every leading `-C`, is inside one) and nothing
# else. It is what git 2.46's `safe.directory=<root>/*` does; the image's git (2.39) has no prefix match.
#
# The trusted roots are a LIST (devices D2): the projects root, where each project's canonical repository keeps its
# main branch, and the worktrees root (WORKTREES_ROOT, a local disk), where the engine makes its working trees with
# `git worktree add`. A working tree's own folder is this user's, but its git directory lives in the canonical
# repository on the share, so git refuses it just the same; it is trusted when it is inside a listed root and at least
# one listed root is another account's (the share is in play).
#
# On local disk every root belongs to this user, so the command runs unchanged: today's behaviour, byte for byte.
# A git command run inside a root passes the trust on to the git commands it starts (hooks, submodules).
#
#   SERVE_GIT_TRUSTED_ROOTS  the roots, separated by `:` (default: $SERVE_DATA_DIR/projects and $SERVE_DATA_DIR/worktrees)
#   SERVE_GIT_TRUSTED_ROOT   the one root of before the list: alone, it is the only root (as before); with
#                            SERVE_GIT_TRUSTED_ROOTS it is one more
#   SERVE_GIT_REAL           the git this runs (default: /usr/bin/git)
set -u

real="${SERVE_GIT_REAL:-/usr/bin/git}"
data="${SERVE_DATA_DIR:-/data}"
if [ -n "${SERVE_GIT_TRUSTED_ROOTS:-}" ]; then
  roots_list="$SERVE_GIT_TRUSTED_ROOTS${SERVE_GIT_TRUSTED_ROOT:+:$SERVE_GIT_TRUSTED_ROOT}"
elif [ -n "${SERVE_GIT_TRUSTED_ROOT:-}" ]; then
  # The old single variable alone means what it always meant: that one root (list the worktrees root beside it with
  # SERVE_GIT_TRUSTED_ROOTS).
  roots_list="$SERVE_GIT_TRUSTED_ROOT"
else
  roots_list="$data/projects:$data/worktrees"
fi

# The working directory the command will run in, after every leading -C (printed), or nothing.
command_dir() {
  local dir next i
  dir="$(pwd -P 2>/dev/null)" || return 1
  local -a args=("$@")
  i=0
  while [ "$i" -lt "${#args[@]}" ]; do
    case "${args[$i]}" in
      -C)
        i=$((i + 1))
        [ "$i" -lt "${#args[@]}" ] || return 1
        next="${args[$i]}"
        if [ -n "$next" ]; then dir="$(cd -- "$dir" 2>/dev/null && cd -- "$next" 2>/dev/null && pwd -P)" || return 1; fi
        ;;
      -c | --git-dir | --work-tree | --namespace | --super-prefix | --config-env) i=$((i + 1)) ;;
      --) break ;;
      -*) ;;
      *) break ;;
    esac
    i=$((i + 1))
  done
  printf '%s' "$dir"
}

# 0 when this command works inside a listed root and at least one listed root is another account's.
inside_trusted_root() {
  local dir root owner root_real foreign=1 inside=1
  dir="$(command_dir "$@")" || return 1
  [ -n "$dir" ] || return 1
  local IFS=':'
  for root in $roots_list; do
    [ -n "$root" ] || continue
    owner="$(stat -c %u -- "$root" 2>/dev/null)" || continue
    root_real="$(cd -- "$root" 2>/dev/null && pwd -P)" || continue
    [ "$owner" != "$EUID" ] && foreign=0
    case "$dir/" in "$root_real"/*) inside=0 ;; esac
  done
  [ "$foreign" -eq 0 ] && [ "$inside" -eq 0 ]
}

if inside_trusted_root "$@"; then exec "$real" -c 'safe.directory=*' "$@"; fi
exec "$real" "$@"
