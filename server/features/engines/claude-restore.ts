/**
 * The session cost Claude Code restores when it resumes a session (`--resume <id>`), read the way it reads it.
 *
 * Measured on the pinned binary (2.1.318) and on 2.1.330, 2026-11-30, with the real binary against a stand-in Messages
 * API: at each process's end (stdin closed, or SIGTERM; never SIGKILL) Claude Code appends a `cost-state` line to the
 * session's transcript, `<config folder>/projects/<working folder, every non-alphanumeric a dash>/<id>.jsonl`, holding
 * the session's running `totalCostUSD`. On `--resume` it takes the LAST valid `cost-state` of that session id (its
 * schema: every figure finite and not negative, the cost at most 1e9) and continues from it, so every `result` of the
 * resumed process carries `total_cost_usd` = restored + this process's spend. A process killed with SIGKILL saves
 * nothing, so the next resume restores an older total. The binary's own words (2.1.330, `total_cost_usd`): "a resumed
 * or forked session continues from the total its transcript saved, when it has one (so the first result already
 * carries the earlier turns)".
 *
 * Found 2026-11-30: the same restored total reached the ledger as one turn's cost, more than once. ./claude-stream.ts takes the turn's cost from `model_usage_since_last_result` where the CLI
 * states it; this restored base is its fallback for a CLI that does not.
 */
import { open, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

/** Claude Code's longest project-folder name before it cuts the name and adds a hash (2.1.318 `ND`, 2.1.330 too). */
const NAME_MAX = 200;
/** How much of the transcript is read at a time, from its end (a `cost-state` is near the end of a used session). */
const CHUNK_BYTES = 1 << 20;
/** The cost schema's ceilings (2.1.318 `Own`): the cost at most 1e9, every other figure at most 1e15. */
const COST_MAX = 1e9;
const FIGURE_MAX = 1e15;
const FIGURES = [
  'totalAPIDuration',
  'totalAPIDurationWithoutRetries',
  'totalToolDuration',
  'totalLinesAdded',
  'totalLinesRemoved',
  'totalDuration',
  'startTime',
] as const;
const MODEL_FIGURES = [
  'inputTokens',
  'outputTokens',
  'cacheReadInputTokens',
  'cacheCreationInputTokens',
  'webSearchRequests',
  'costUSD',
] as const;
const OPTIONAL_MODEL_FIGURES = [
  'thinkingTokens',
  'cacheCreationEphemeral5mInputTokens',
  'cacheCreationEphemeral1hInputTokens',
] as const;
/** A model name may hold no control or format character (the schema's key check). */
const MODEL_NAME = /^[^\p{Cc}\p{Cf}]+$/u;

/** A project folder's name, as Claude Code makes it: every non-alphanumeric a dash. */
export const projectFolderName = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-');

const figure = (value: unknown, max = FIGURE_MAX): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;

/** The restored total of one transcript line, or null when it is not a `cost-state` of `sessionId` Claude Code takes. */
export function costStateTotal(line: string, sessionId: string): number | null {
  if (!line.includes('"cost-state"')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const state = parsed as Record<string, unknown>;
  if (state['type'] !== 'cost-state' || state['sessionId'] !== sessionId) return null;
  if (!figure(state['totalCostUSD'], COST_MAX) || !FIGURES.every((key) => figure(state[key]))) return null;
  const hasUnknown = state['hasUnknownModelCost'];
  if (hasUnknown !== undefined && typeof hasUnknown !== 'boolean') return null;
  const usage = state['modelUsage'];
  if (typeof usage !== 'object' || usage === null || Array.isArray(usage)) return null;
  const models = Object.entries(usage as Record<string, unknown>);
  const sums = new Map<string, number>();
  for (const [name, model] of models) {
    if (!MODEL_NAME.test(name) || typeof model !== 'object' || model === null) return null;
    const m = model as Record<string, unknown>;
    if (!MODEL_FIGURES.every((key) => figure(m[key]))) return null;
    if (!OPTIONAL_MODEL_FIGURES.every((key) => m[key] === undefined || figure(m[key]))) return null;
    for (const key of MODEL_FIGURES.slice(0, 4)) sums.set(key, (sums.get(key) ?? 0) + (m[key] as number));
  }
  // The schema's refinement: each token count summed over the models stays within the ceiling.
  if ([...sums.values()].some((sum) => sum > FIGURE_MAX)) return null;
  return state['totalCostUSD'] as number;
}

/** The project folders the transcript may be in: the working folder's own name, then a cut name's hashed variants. */
async function candidateFolders(projects: string, cwd: string): Promise<string[]> {
  // Claude Code names the folder after the folder it runs in as the system reports it (links resolved).
  const real = await realpath(cwd).catch(() => cwd);
  const names = [...new Set([projectFolderName(real), projectFolderName(cwd)])];
  const short = names.filter((name) => name.length <= NAME_MAX);
  const cut = names.filter((name) => name.length > NAME_MAX).map((name) => `${name.slice(0, NAME_MAX)}-`);
  if (cut.length === 0) return short.map((name) => join(projects, name));
  // A long path's folder ends in a hash of the path: any folder with the cut name and that ending is a candidate.
  const entries = await readdir(projects).catch(() => [] as string[]);
  const hashed = entries.filter((entry) => cut.some((prefix) => entry.startsWith(prefix)));
  return [...short, ...hashed].map((name) => join(projects, name));
}

/**
 * The last line of `file` that holds `marker` and for which `pick` answers, reading from the end; undefined when none
 * does, 'unreadable' when the file cannot be read.
 */
async function lastLine<T>(
  file: string,
  marker: string,
  pick: (line: string) => T | null,
): Promise<T | undefined | 'unreadable'> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(file, 'r');
  } catch {
    return 'unreadable';
  }
  const take = (line: Buffer): T | null => (line.includes(marker) ? pick(line.toString('utf8')) : null);
  try {
    let end = (await handle.stat()).size;
    // The start of the line the chunk after this one began in (it continues into this chunk; it has no newline).
    let carry = Buffer.alloc(0);
    while (end > 0) {
      const start = Math.max(0, end - CHUNK_BYTES);
      const chunk = Buffer.alloc(end - start);
      await handle.read(chunk, 0, chunk.length, start);
      const bytes = Buffer.concat([chunk, carry]);
      // Split on newline bytes (never inside a UTF-8 character); the first piece may continue in an earlier chunk.
      let stop = bytes.length;
      for (let at = bytes.lastIndexOf(0x0a, chunk.length - 1); at >= 0; at = bytes.lastIndexOf(0x0a, at - 1)) {
        const found = take(bytes.subarray(at + 1, stop));
        if (found !== null) return found;
        stop = at;
        if (at === 0) break;
      }
      carry = Buffer.from(bytes.subarray(0, stop));
      end = start;
    }
    return take(carry) ?? undefined;
  } catch {
    return 'unreadable';
  } finally {
    await handle.close();
  }
}

/**
 * The total Claude Code restores on `--resume <sessionId>` in `cwd` under `configDir`: its transcript's last valid
 * `cost-state` of that session, 0 when it has none (Claude Code then starts from 0). Null when the transcript cannot be
 * found or read: what the resumed process starts from is then unknown.
 */
export async function restoredCostOf(configDir: string, cwd: string, sessionId: string): Promise<number | null> {
  // Claude Code's session ids are UUIDs; anything else is never a file name to look for.
  if (!/^[A-Za-z0-9-]{1,200}$/.test(sessionId)) return null;
  const projects = join(configDir, 'projects');
  for (const folder of await candidateFolders(projects, cwd)) {
    const file = join(folder, `${sessionId}.jsonl`);
    const found = await lastLine(file, '"cost-state"', (line) => costStateTotal(line, sessionId));
    if (found === 'unreadable') continue;
    return found ?? 0;
  }
  return null;
}
