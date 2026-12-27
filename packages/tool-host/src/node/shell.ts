import { existsSync } from 'node:fs';
/**
 * The shell commands run in: bash where it is installed, else `/bin/sh`. Models write bash (`set -o pipefail`,
 * `[[ … ]]`, arrays), and on Debian `/bin/sh` is dash, which refuses it (2026-11-26: a session's checks failed with
 * "Illegal option -o pipefail" and the agent had to rewrite them).
 */
export const POSIX_SHELL = existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
