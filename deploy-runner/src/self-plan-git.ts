/**
 * The git port of self-plan.ts over the real `git` binary: an argv (never a shell), a capped time and output, the
 * repository named with `-C` and trusted with `-c safe.directory=<repo>` (a share that squashes ownership makes git
 * refuse a repository it does not own otherwise). Nothing is fetched and nothing is written.
 */
import { execFile } from 'node:child_process';
import type { GitPort } from './self-plan.ts';

export function gitPort(bin = 'git', timeoutMs = 60_000): GitPort {
  return {
    run: (repo, args) =>
      new Promise((resolve) => {
        execFile(
          bin,
          ['-c', `safe.directory=${repo}`, '-C', repo, ...args],
          {
            timeout: timeoutMs,
            maxBuffer: 32 * 1024 * 1024,
            killSignal: 'SIGKILL',
            env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
          },
          (error, stdout) => {
            if (error === null) {
              resolve({ code: 0, stdout });
              return;
            }
            resolve({ code: typeof error.code === 'number' ? error.code : 124, stdout });
          },
        );
      }),
  };
}
