/**
 * Which transcript files a person may name to this app (`registerClaudeTranscript`, review fix 2026-11-21). A hook
 * names its run's transcript by path; the server reads that file, so the path is CONFINED before anything touches the
 * disk: it must be under the `projects/` folder of one of the person's own Claude accounts' config folders here, or,
 * for the install's owner only (`isLocalPerson`: the first person, never another admin; the server is their own
 * local engine and the folder is their machine's), under the `projects/` folder of their own Claude Code
 * configuration (`CLAUDE_CONFIG_DIR`, else `~/.claude`, as Claude Code reads it). Anything else is refused
 * with the same answer whether or not it exists, before any stat: no existence oracle, no read of another person's
 * files.
 *
 * Checked twice: lexically (no filesystem call for a path outside every allowed folder), then again after `realpath`,
 * so a link inside an allowed folder pointing out of it is refused too.
 */
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { isLocalPerson, type Principal } from '../../core/auth/principal.ts';
import { forbidden } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { claudeAccountConfigs } from './claude-transcripts.ts';

/** Tests only: the Claude Code configuration folder the install's owner uses (null: the real one). */
let claudeHomeOverride: string | null = null;
export function setPlainClaudeHome(folder: string | null): void {
  claudeHomeOverride = folder;
}

/** The install's owner's Claude Code configuration folder (this machine's), as Claude Code finds it. */
function plainClaudeHome(env: Readonly<Record<string, string | undefined>> = process.env): string {
  if (claudeHomeOverride !== null) return claudeHomeOverride;
  const given = env['CLAUDE_CONFIG_DIR'];
  if (given !== undefined && given !== '' && isAbsolute(given)) return given;
  return join(env['HOME'] ?? homedir(), '.claude');
}

const inside = (path: string, folder: string): boolean => path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** `path` with every link resolved: the real path, else its deepest existing folder's real path plus the rest. */
async function realOrNearest(path: string): Promise<string> {
  const rest: string[] = [];
  let at = path;
  for (;;) {
    const real = await realpath(at).catch(() => null);
    if (real !== null) return rest.length === 0 ? real : join(real, ...rest.reverse());
    const up = dirname(at);
    if (up === at) return path;
    rest.push(basename(at));
    at = up;
  }
}

interface Place {
  readonly folder: string;
  readonly account: string | null;
}

export interface ConfinedTranscript {
  /** The real path (links resolved). */
  readonly path: string;
  /** The Claude account whose folder holds it, or null (the person's own Claude Code folder). */
  readonly account: string | null;
}

const REFUSED = 'That transcript is not in one of your Claude folders.';

/** `path` confined to the person's Claude folders (see the header), or a 403 with no filesystem call. */
export async function confineTranscript(
  services: AppServices,
  principal: Principal,
  path: string,
): Promise<ConfinedTranscript> {
  const asked = resolve(path);
  const places: Place[] = (await claudeAccountConfigs(services, principal)).map((account) => ({
    folder: join(account.dir, 'projects'),
    account: account.id,
  }));
  if (isLocalPerson(principal)) places.push({ folder: join(plainClaudeHome(), 'projects'), account: null });
  // The allowed folders as written and as they really are (a temp folder behind a link, a home on another disk).
  const allowed: Place[] = [];
  for (const place of places) {
    allowed.push(place);
    const real = await realpath(place.folder).catch(() => null);
    if (real !== null && real !== place.folder) allowed.push({ folder: real, account: place.account });
  }
  // 1. Lexically: a path outside every allowed folder is refused before anything looks at it.
  if (!allowed.some((place) => inside(asked, place.folder))) throw forbidden(REFUSED);
  // 2. Really: a link inside an allowed folder must not lead out of it.
  const real = await realOrNearest(asked);
  const found = allowed.find((place) => inside(real, place.folder));
  if (found === undefined) throw forbidden(REFUSED);
  return { path: real, account: found.account };
}
