/**
 * The app's `GitPort` (./self-plan-rules.ts): `git` run in-process with `execFile`, argv only (never a shell), with a
 * clean environment (no GIT_DIR or hook path the app's own environment might carry), a time limit and a size limit.
 * A git that is missing or fails answers `ok: false`; the plan then refuses with what could not be read.
 */
import { execFile } from 'node:child_process';
import type { GitPort } from './self-plan-rules.ts';

const TIMEOUT_MS = 30_000;
const MAX_BUFFER = 8 * 1024 * 1024;

export function execGit(binary = 'git'): GitPort {
  return {
    git: (args) =>
      new Promise((resolve) => {
        execFile(
          binary,
          [...args],
          {
            timeout: TIMEOUT_MS,
            maxBuffer: MAX_BUFFER,
            env: {
              PATH: process.env['PATH'] ?? '/usr/bin:/bin',
              HOME: process.env['HOME'] ?? '/tmp',
              GIT_TERMINAL_PROMPT: '0',
              LC_ALL: 'C',
            },
            encoding: 'utf8',
          },
          (error, stdout) => {
            const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 128;
            resolve({ ok: error === null, stdout, code });
          },
        );
      }),
  };
}
