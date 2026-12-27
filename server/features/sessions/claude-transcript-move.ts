/**
 * A projectless chat moved into a project takes its Claude Code conversation with it (2026-11-24). Claude Code
 * keeps a session at `<config>/projects/<folder named for its cwd>/<id>.jsonl` and resumes it only from that cwd, so
 *. COPIES each account's transcript of the chat into the folder named for the project's own
 * folder, with the `cwd` of every line rewritten to it (the old file stays; the chat's own folder is removed). The
 * resume ids are kept per session and account (`engine_claude_sessions`), so the next turn resumes there. A transcript
 * that cannot be copied is skipped: that account's next turn starts fresh with the handoff summary instead.
 */
import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { transcriptCopies } from './claude-transcript-copies.ts';

/** The folder name Claude Code gives a cwd: every character but a letter or digit becomes a dash. */
export const claudeFolderNameOf = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-');

/** `text` (a JSONL transcript) with every line's `cwd` that names `from` rewritten to `to`. */
export function withCwd(text: string, from: readonly string[], to: string): string {
  return text
    .split('\n')
    .map((line) => {
      if (line.trim() === '') return line;
      try {
        const value = JSON.parse(line) as unknown;
        if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
          const record = value as Record<string, unknown>;
          if (typeof record['cwd'] === 'string' && from.includes(record['cwd'])) {
            return JSON.stringify({ ...record, cwd: to });
          }
        }
      } catch {
        // A line that is not JSON is kept as it is.
      }
      return line;
    })
    .join('\n');
}

/** Copies the transcript `<engineSessionId>.jsonl` under `config` from the old cwd's folder to the new one's. */
export async function moveTranscript(
  config: string,
  engineSessionId: string,
  oldDir: string,
  newDir: string,
): Promise<boolean> {
  if (!/^[\w-]{1,200}$/.test(engineSessionId)) return false;
  const projects = join(config, 'projects');
  const olds = [oldDir, await realpath(oldDir).catch(() => oldDir)];
  const news = await realpath(newDir).catch(() => newDir);
  const newest = (await transcriptCopies(config, engineSessionId))[0];
  if (newest === undefined) return false;
  const target = join(projects, claudeFolderNameOf(news));
  await mkdir(target, { recursive: true, mode: 0o700 });
  // Written beside and put in place whole: a copy cut short is never the conversation.
  const file = join(target, `${engineSessionId}.jsonl`);
  const part = `${file}.carry`;
  try {
    await writeFile(part, withCwd(await readFile(newest.path, 'utf8'), olds, news), { mode: 0o600 });
    await rename(part, file);
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
  return true;
}

/** The working folder a transcript's first lines name, or null. */
async function cwdOf(file: string): Promise<string | null> {
  const head = (await readFile(file, 'utf8').catch(() => '')).slice(0, 64 * 1024);
  for (const line of head.split('\n')) {
    try {
      const cwd = (JSON.parse(line) as { readonly cwd?: unknown }).cwd;
      if (typeof cwd === 'string' && cwd !== '') return cwd;
    } catch {
      // Not a JSON line (or cut at the 64 KiB): the next one.
    }
  }
  return null;
}

/**
 * Makes the conversation `engineSessionId` under `config` resumable from `dir` (a session that moved into its own
 * lane, or back to the project's folder after its lane ended, ./own-lane.ts): when Claude Code keeps it, or a newer copy
 * of it (it ran elsewhere since), under another folder's name, it is copied to `dir`'s with its `cwd` rewritten (`moveTranscript`). Answers whether it is there now;
 * a conversation found nowhere is left to start fresh.
 */
export async function keepConversationAt(config: string, engineSessionId: string, dir: string): Promise<boolean> {
  if (!/^[\w-]{1,200}$/.test(engineSessionId)) return false;
  const real = await realpath(dir).catch(() => dir);
  const copies = await transcriptCopies(config, engineSessionId);
  const newest = copies[0];
  if (newest === undefined) return false;
  const here = copies.find((copy) => copy.folder === claudeFolderNameOf(real));
  if (here !== undefined && here.lastAt >= newest.lastAt) return true;
  const from = await cwdOf(newest.path);
  return from === null ? here !== undefined : moveTranscript(config, engineSessionId, from, dir);
}
