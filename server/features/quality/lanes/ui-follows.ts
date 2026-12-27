/**
 * The `ui-follows` turn-end check (2026-12-11): a turn
 * that changes what the person can use (the API contract, a setting) without touching any of the app's screens is
 * sent back, asking where the person sees it. Anything they can see, choose or use is done only when it is in the UI
 * (AGENTS.md › Definition of done). It runs for this app's agent and for Claude Code turns alike (beside session-end).
 *
 * Per project, from `.cuckcode/ui-follows.json` in its folder: `{ "contract": [globs], "ui": [globs] }` (a project
 * without the file is not checked). An agent whose change truly has nothing a person sees says so in its reply's first
 * line ("No UI: …"), and the turn ends. Switched by the supervisor protection `uiFollows` (Project settings ›
 * Supervisor, and per chat in its settings); sent back at most twice, then the turn ends as not done.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PASS, type StopGateInput, type StopGatePort, type StopVerdict } from '@cuckcode/agent-runtime/quality';
import { matchesGlob } from '../../../../packages/agent-runtime/src/planning/paths.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import type { AppServices } from '../../../core/module.ts';
import { sessionTreeDir } from '../../acceptance/host.ts';
import { openForCode } from '../../code/workspace.ts';
import { CLAUDE_CODE_SESSION } from '../../sessions/session-start.ts';
import { turnProtections } from '../../supervisor/protections.ts';

export interface UiFollowsConfig {
  /** What the person can use is declared here (an API contract, the settings). */
  readonly contract: readonly string[];
  /** The app's screens. */
  readonly ui: readonly string[];
}

export const UI_FOLLOWS_FILE = '.cuckcode/ui-follows.json';
/** How many times one turn is sent back before it ends as not done. */
export const UI_FOLLOWS_RETURNS = 2;

/** A reply that says, first, that its change has nothing a person sees. */
const DECLARED_NO_UI = /^\s*(?:\*\*)?no ui\b/i;

export const uiFollowsMessage = (contract: readonly string[]): string =>
  `You changed what the person can use (${contract.slice(0, 4).join(', ')}) but none of the app's screens. ` +
  'Anything the person can see, choose or use is done only when it is in the UI, with copy in every language, and ' +
  'checked there (AGENTS.md › Definition of done). Build where they see it now (the picker, the settings section, ' +
  'the list or the button). If this change truly has nothing a person sees, say so in the first line of your reply, ' +
  'starting "No UI:", and why.';

/** The check's decision for one stop (pure: ./ui-follows.test.ts). */
export function uiFollowsVerdict(input: {
  readonly changed: readonly string[];
  readonly config: UiFollowsConfig | null;
  readonly lastText: string;
  readonly returns: number;
}): StopVerdict {
  const { config } = input;
  if (config === null) return PASS;
  const contract = input.changed.filter((file) => config.contract.some((glob) => matchesGlob(glob, file)));
  if (contract.length === 0) return PASS;
  if (input.changed.some((file) => config.ui.some((glob) => matchesGlob(glob, file)))) return PASS;
  if (DECLARED_NO_UI.test(input.lastText)) return PASS;
  if (input.returns >= UI_FOLLOWS_RETURNS)
    return { verdict: 'halt', check: 'ui-follows: the change is not in the app’s UI yet' };
  return {
    verdict: 'return',
    check: 'ui-follows: the contract changed but no app screen',
    message: uiFollowsMessage(contract),
  };
}

/** A project's config, or null when it has none (or it cannot be read as one). */
export async function readUiFollows(dir: string): Promise<UiFollowsConfig | null> {
  try {
    const raw = JSON.parse(await readFile(path.join(dir, UI_FOLLOWS_FILE), 'utf8')) as Partial<UiFollowsConfig>;
    const strings = (value: unknown): readonly string[] =>
      Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    const contract = strings(raw.contract);
    const ui = strings(raw.ui);
    return contract.length === 0 || ui.length === 0 ? null : { contract, ui };
  } catch {
    return null;
  }
}

export function uiFollowsGate(services: AppServices, principal: Principal): StopGatePort {
  return {
    id: 'ui-follows',
    switch: 'sessionEnd',
    async atStop(input: StopGateInput) {
      if (input.changedPaths.length === 0) return PASS;
      const { session } = input;
      // A Claude Code turn names no session of ours (its gates run on a stand-in id): the project's switches then.
      const sessionId = session.id === CLAUDE_CODE_SESSION ? null : session.id;
      const on = await turnProtections(services, principal, session.projectId, sessionId ?? undefined);
      if (!on.uiFollows) return PASS;
      const project = await openForCode(services.db, services, principal, session.projectId, 'read').catch(() => null);
      if (project === null) return PASS;
      const dir = await sessionTreeDir(services, project, sessionId).catch(() => project.dir);
      return uiFollowsVerdict({
        changed: input.changedPaths,
        config: await readUiFollows(dir),
        lastText: input.lastText,
        returns: input.returns,
      });
    },
  };
}
