/**
 * A session's Claude account changed (the project's account, or the chat's own pick: ./claude-account-pick.ts): its
 * Claude Code conversation goes with it (2026-11-24, again 2026-11-29). Claude Code keeps sessions in the
 * account's own config folder (`projects/<folder>/<id>.jsonl`) and never reads another account's, so the next turn on
 * the new account used to start fresh. Now the conversation the session ran LAST (`resumePlan`: the newest of its
 * resume ids, one per account) is COPIED (never moved or deleted; same folder name, same file, its cwd untouched)
 * into the new account's folder and the resume id is recorded for the new account (before the copy takes its name:
 * the transcript reader never finds it unclaimed), so the turn `--resume`s there.
 * Switching back later carries the newer conversation back the same way (an account's older copy is replaced).
 *
 * What Claude Code keeps per session beside the transcript goes with it, each when it is there (measured on 2.1.330,
 * 2026-11-29; `carrySidecars`):
 *  - `projects/<folder>/<id>/`: its subagents' transcripts, tool results kept on disk, workflows;
 *  - `file-history/<id>/`: the file checkpoints its rewind reads;
 *  - `todos/<id>-*.json` and `tasks/<id>/`: its to-do lists (older versions, and the task list);
 *  - `session-env/<id>/`.
 * A background task does not outlive the run that started it (a turn holds until its background agents report; a
 * shell left running ends with the run, and the next resume reports it stopped from the transcript itself). A
 * sidecar that cannot be copied is skipped: the conversation still resumes.
 *
 * No transcript, or a copy that fails: `lost`, and the turn starts fresh with the handoff summary (./claude-handoff.ts)
 * and a short note in the reply instead (./on-claude-code.ts).
 */
import { copyFile, cp, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { transcriptCopies } from './claude-transcript-copies.ts';

export interface AccountCarryPorts {
  /** The session's resume ids under OTHER accounts, newest first. */
  readonly others: () => Promise<readonly { readonly accountId: string; readonly engineSessionId: string }[]>;
  /** An account's Claude Code config folder. */
  readonly configOf: (accountId: string) => string;
  /** Records the resume id for the new account. */
  readonly save: (engineSessionId: string) => Promise<void>;
}

const isDir = (path: string): Promise<boolean> =>
  stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );

/** The conversation's newest copy under an account's config folder (a chat that changed folders left one in each). */
async function transcriptIn(config: string, engineSessionId: string): Promise<{ folder: string; file: string } | null> {
  const newest = (await transcriptCopies(config, engineSessionId))[0];
  return newest === undefined ? null : { folder: newest.folder, file: newest.path };
}

/** Copies what Claude Code keeps beside the session's transcript (see the header), each when it is there. */
export async function carrySidecars(from: string, to: string, folder: string, engineSessionId: string): Promise<void> {
  const dirs = [
    join('projects', folder, engineSessionId),
    join('file-history', engineSessionId),
    join('tasks', engineSessionId),
    join('session-env', engineSessionId),
  ];
  for (const dir of dirs) {
    if (!(await isDir(join(from, dir)))) continue;
    await cp(join(from, dir), join(to, dir), { recursive: true, force: true }).catch(() => undefined);
  }
  const todos = (await readdir(join(from, 'todos')).catch(() => [] as string[])).filter(
    (name) => name.startsWith(`${engineSessionId}-`) && name.endsWith('.json'),
  );
  if (todos.length === 0) return;
  await mkdir(join(to, 'todos'), { recursive: true, mode: 0o700 });
  for (const name of todos) await copyFile(join(from, 'todos', name), join(to, 'todos', name)).catch(() => undefined);
}

/** The resume id carried to the new account (its copy made and recorded), or null when nothing could be carried. */
export async function carryResume(ports: AccountCarryPorts, newAccountId: string): Promise<string | null> {
  const target = ports.configOf(newAccountId);
  for (const other of await ports.others().catch(() => [])) {
    try {
      const source = ports.configOf(other.accountId);
      const found = await transcriptIn(source, other.engineSessionId);
      if (found === null) continue;
      const dir = join(target, 'projects', found.folder);
      await mkdir(dir, { recursive: true, mode: 0o700 });
      // Copied under a name the transcript reader skips, the resume id recorded, THEN put in place: the reader
      // (./claude-transcripts.ts) never finds the file before the chat's id for this account, so it never takes the
      // copy for a terminal's new session (2026-12-01: a switched chat was duplicated that way).
      const file = join(dir, `${other.engineSessionId}.jsonl`);
      const part = `${file}.carry`;
      try {
        await copyFile(found.file, part);
        await carrySidecars(source, target, found.folder, other.engineSessionId);
        await ports.save(other.engineSessionId);
        await rename(part, file);
      } catch (error) {
        await rm(part, { force: true });
        throw error;
      }
      return other.engineSessionId;
    } catch {
      // A copy that fails falls back to the handoff summary.
    }
  }
  return null;
}

/** How a turn on an account continues the session's Claude Code conversation (`resumePlan`). */
export type ResumePlan =
  /** It never ran on Claude Code: a fresh conversation. */
  | { readonly kind: 'fresh' }
  /** It ran on this account last: its own conversation. */
  | { readonly kind: 'own'; readonly resumeId: string }
  /** It ran on another account last: that conversation, copied here. */
  | { readonly kind: 'carried'; readonly resumeId: string; readonly from: string }
  /** It ran on another account last and that conversation could not be copied: a fresh one, said in the reply. */
  | { readonly kind: 'lost'; readonly from: string };

/**
 * `rows`: the session's resume ids, one per account, newest first. The newest is the conversation it ran last; on
 * another account it is carried to `accountId` (`carryResume`), never an older one (that would miss the turns since).
 */
export async function resumePlan(
  rows: readonly { readonly accountId: string; readonly engineSessionId: string }[],
  accountId: string,
  ports: Omit<AccountCarryPorts, 'others'>,
): Promise<ResumePlan> {
  const newest = rows[0];
  if (newest === undefined) return { kind: 'fresh' };
  if (newest.accountId === accountId) return { kind: 'own', resumeId: newest.engineSessionId };
  const carried = await carryResume({ ...ports, others: () => Promise.resolve([newest]) }, accountId);
  return carried === null
    ? { kind: 'lost', from: newest.accountId }
    : { kind: 'carried', resumeId: carried, from: newest.accountId };
}

/**
 * Whether a run on a carried conversation failed because Claude Code would not resume it there (an organisation's
 * conversation it resumes only under that organisation, 2.1.330; or one it cannot find): the turn then starts fresh
 * instead of failing.
 */
export const resumeRefused = (said: string | null): boolean =>
  /resumes the conversation only under|does not resume it under|can't use that conversation|no conversation found with session id/i.test(
    said ?? '',
  );
