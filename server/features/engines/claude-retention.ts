/**
 * Claude Code keeps every conversation of this app's Claude accounts (2026-12-15, Sample-app). Claude Code deletes a conversation untouched for `cleanupPeriodDays` days each time it
 * starts (2.1.318). This app's account folders never
 * set it, so a chat idle for a month, or one whose conversation was copied in with its old date, lost its conversation
 * and could only start fresh from a summary. The account folder's own `settings.json` (Claude Code's user settings,
 * read by every run and terminal that uses the folder) says to keep them for `KEEP_TRANSCRIPT_DAYS`, written before
 * Claude Code starts; the folder's other settings stay, a longer setting is never lowered, and a file that is not JSON
 * is left alone (Claude Code would refuse it too, and pause its cleanup).
 */
import { access, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** About ten years: Claude Code's own suggestion for keeping transcripts "for a long time". */
export const KEEP_TRANSCRIPT_DAYS = 3650;

/** Makes the account folder `configDir` keep Claude Code's conversations (see the header). Idempotent. */
export async function keepClaudeTranscripts(configDir: string): Promise<void> {
  const file = join(configDir, 'settings.json');
  let settings: Record<string, unknown> = {};
  let text: string | null = null;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (text !== null) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
    settings = parsed as Record<string, unknown>;
  }
  const days = settings['cleanupPeriodDays'];
  if (typeof days === 'number' && days >= KEEP_TRANSCRIPT_DAYS) return;
  await mkdir(configDir, { recursive: true, mode: 0o700 });
  const next = join(configDir, `.settings.json.${String(process.pid)}.${String(Date.now())}.tmp`);
  await writeFile(next, `${JSON.stringify({ ...settings, cleanupPeriodDays: KEEP_TRANSCRIPT_DAYS }, null, 2)}\n`, {
    mode: 0o600,
  });
  await rename(next, file);
}

/**
 * At start-up, every Claude account folder under the engines' root (`<root>/<org>/<account>/config`, one Claude Code
 * has signed in to: it holds `.claude.json`) keeps its conversations, before any run or terminal starts Claude Code.
 * Answers how many folders it set; a folder it cannot set is reported to `failed` and the rest go on.
 */
export async function keepAllClaudeTranscripts(
  root: string,
  failed: (configDir: string, error: unknown) => void,
): Promise<number> {
  let set = 0;
  for (const org of await readdir(root).catch(() => [] as string[]))
    for (const account of await readdir(join(root, org)).catch(() => [] as string[])) {
      const config = join(root, org, account, 'config');
      if (
        !(await access(join(config, '.claude.json')).then(
          () => true,
          () => false,
        ))
      )
        continue;
      try {
        await keepClaudeTranscripts(config);
        set += 1;
      } catch (error) {
        failed(config, error);
      }
    }
  return set;
}
