/**
 * Background agents survive a Stop (2026-12-13: Chat One's agent after the person only stopped the reply). Claude Code marks every background agent of a run
 * `stoppedByUser` when the run is interrupted, and then refuses `SendMessage` to it. A Stop in this app stops the
 * reply, never the person's agents: after each turn, a background agent marked so during that turn is marked
 * resumable again, so the chat (or the person) can wake it with SendMessage and it continues from its transcript.
 */
import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { transcriptFileOf } from './claude-transcripts.ts';

/** How many background agents of conversation `engineSessionId` (under `configDir`) were made resumable again. */
export async function releaseStoppedAgents(configDir: string, engineSessionId: string, since: number): Promise<number> {
  const file = await transcriptFileOf(configDir, engineSessionId);
  if (file === null) return 0;
  const dir = join(dirname(file.path), engineSessionId, 'subagents');
  const names = await readdir(dir).catch(() => [] as string[]);
  let released = 0;
  for (const name of names) {
    if (!name.endsWith('.meta.json')) continue;
    const path = join(dir, name);
    const changed = await stat(path).catch(() => null);
    if (changed === null || changed.mtimeMs < since) continue;
    let meta: unknown;
    try {
      meta = JSON.parse(await readFile(path, 'utf8'));
    } catch {
      continue;
    }
    if (typeof meta !== 'object' || meta === null) continue;
    const record = meta as Record<string, unknown>;
    if (record['stoppedByUser'] !== true || record['requestShape'] !== 'background') continue;
    // Written whole beside it, then moved over it: a reader never sees half a file.
    const next = `${path}.cuck-${String(process.pid)}`;
    await writeFile(next, JSON.stringify({ ...record, stoppedByUser: false }));
    await rename(next, path);
    released += 1;
  }
  return released;
}
