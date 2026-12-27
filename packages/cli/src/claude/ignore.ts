/**
 * Keeping a file this app writes for the person out of git (review fix 2026-11-21): `.claude/settings.local.json`
 * names the person's own project id, so it must never be committed. When git does not ignore it already, one line is
 * added to the checkout's `info/exclude` (shared by every worktree of the repository; never the repository's own
 * `.gitignore`, which is the team's). Outside git, nothing to do. Never fails setup: a problem leaves things as they
 * were.
 */
import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

const GIT_TIMEOUT_MS = 5_000;

/** Git's exit code and stdout for `args` in `folder` (null: git did not run). */
function git(folder: string, args: readonly string[]): Promise<{ code: number; out: string } | null> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-C', folder, ...args],
      { timeout: GIT_TIMEOUT_MS, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } },
      (error, stdout) => {
        if (error === null) resolve({ code: 0, out: stdout });
        else if (typeof error.code === 'number') resolve({ code: error.code, out: stdout });
        else resolve(null);
      },
    );
  });
}

/** Whether git TRACKS `file` (relative to `folder`): then no exclude rule keeps it out of a commit. */
export async function trackedByGit(folder: string, file: string): Promise<boolean> {
  return (await git(folder, ['ls-files', '--error-unmatch', '--', file]))?.code === 0;
}

/**
 * Stops tracking `file` and only it (`git rm --cached`: the index forgets it, the file stays on disk; the person
 * commits the removal), then keeps it out of git in `info/exclude`. Answers whether git untracked it.
 */
export async function untrackFile(folder: string, file: string): Promise<boolean> {
  const removed = await git(folder, ['rm', '--cached', '--quiet', '--', file]);
  if (removed?.code !== 0) return false;
  await keepOutOfGit(folder, file);
  return true;
}

/** Makes git ignore `file` (relative to `folder`) for this checkout, if it does not already. */
export async function keepOutOfGit(folder: string, file: string): Promise<void> {
  try {
    const checked = await git(folder, ['check-ignore', '-q', '--', file]);
    // 0: ignored already; anything but 1 (not ignored): not a git checkout, or git failed.
    if (checked?.code !== 1) return;
    const top = await git(folder, ['rev-parse', '--show-toplevel']);
    const exclude = await git(folder, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']);
    if (top?.code !== 0 || exclude?.code !== 0) return;
    const root = top.out.trim();
    const excludeFile = exclude.out.trim();
    const here = await realpath(folder).catch(() => folder);
    const relative = path.relative(root, path.join(here, file)).split(path.sep).join('/');
    if (relative.startsWith('..')) return;
    const line = `/${relative}`;
    const text = await readFile(excludeFile, 'utf8').catch(() => '');
    if (text.split(/\r?\n/).includes(line)) return;
    await mkdir(path.dirname(excludeFile), { recursive: true });
    await appendFile(excludeFile, `${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`);
  } catch {
    // Left as it was: setup still works, git may show the file.
  }
}
