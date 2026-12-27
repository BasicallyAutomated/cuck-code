/**
 * Where a session's instruction files come from, and the lazy layer that loads the rest (areas, 2026-11-21):
 *
 *  - THE SOURCE: a hub-hosted session reads its project's folder on the hub (the hosting's `instructions`). A session
 *    whose tools run elsewhere — the person's machine (client-hosted), a worker lease, an SSH machine — reads them
 *    through its tool host (`hostInstructionSource`), so the files are the ones in the checkout the tools act on, not
 *    the hub's copy. One source per turn (built once, on first use).
 *  - THE START FOLDER: the session's focus (`agent_sessions.focus_path`): its folders' nested files load at the start.
 *  - THE BUDGET: 15% of the turn's model's context window (`instructionBudget`), the start's files and the lazy ones
 *    together; a small model's is a small window's (`turnInstructionBudget`, the lean start).
 *  - THE LAZY LAYER (`createLazyInstructions`): at each step boundary, the nested files and conditional rules of the
 *    folders the step reached, once per session. Its per-session state outlives the per-turn runtimes (one map per
 *    server process); a restart forgets it, and a file is then loaded again the next time the work reaches it.
 *  - `read_instructions` (D15, `instructionToolSet`): a file over its share is given as its always sections, its start
 *    and a heading index; the tool loads one indexed section through the SAME source, so it reads the checkout the
 *    loader read.
 */
import { normalizeAreaPath } from '@cuckcode/agent-runtime/areas';
import type { ToolHostPort } from '@cuckcode/agent-runtime';
import {
  createInstructionToolSet,
  createLazyInstructions,
  hostInstructionSource,
  instructionBudget,
  type InstructionBoundary,
  type InstructionSource,
  type LazyInstructionState,
  type ToolSet,
} from '@cuckcode/agent-runtime/tools';
import { LEAN_INSTRUCTION_WINDOW_TOKENS, leanStartFor } from '@cuckcode/agent-runtime/profiles';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';
import { hostingOf } from './hosting.ts';
import { asOwner, type SessionOwner } from './store.ts';

const NO_USER_FILE: Pick<InstructionSource, 'readUser'> = { readUser: () => Promise.resolve(null) };

const lazyStates = new WeakMap<AppServices, Map<string, LazyInstructionState>>();

/** The process's lazy instruction state, per session (what each session has loaded). */
export function lazyInstructionStateOf(services: AppServices): Map<string, LazyInstructionState> {
  let state = lazyStates.get(services);
  if (state === undefined) {
    state = new Map();
    lazyStates.set(services, state);
  }
  return state;
}

/** The session's focus folder, root-relative, or null (the root, an unreadable row, an invalid stored path). */
export async function sessionFocusOf(
  services: AppServices,
  owner: SessionOwner,
  sessionId: string,
): Promise<string | null> {
  const row = await asOwner(services, owner, (db) =>
    db.selectFrom('agent_sessions').select('focus_path').where('id', '=', sessionId).executeTakeFirst(),
  ).catch(() => undefined);
  const stored = row?.focus_path ?? null;
  if (stored === null) return null;
  try {
    return normalizeAreaPath(stored);
  } catch {
    return null;
  }
}

/**
 * The instruction budget, in characters, for the model a turn asks for (else the default model). A small model starts
 * lean (HW §4, packages/agent-runtime/src/profiles/lean.ts): its budget is a small window's, so a long AGENTS.md
 * arrives as its always sections, its start and a heading index, and `read_instructions` loads the rest on demand.
 */
export function turnInstructionBudget(services: Pick<AppServices, 'models'>, modelId: string | undefined): number {
  const id = modelId ?? services.models.defaultModelId;
  const window = services.models.find(id)?.contextWindow ?? null;
  return leanStartFor({ id, contextWindow: window })
    ? instructionBudget(Math.min(window ?? LEAN_INSTRUCTION_WINDOW_TOKENS, LEAN_INSTRUCTION_WINDOW_TOKENS))
    : instructionBudget(window);
}

export interface TurnInstructions {
  /** The turn's instruction source (built once, on first use); null when the project's folder cannot be read. */
  readonly open: (signal: AbortSignal) => Promise<InstructionSource | null>;
  /** The session's start folder. */
  readonly startDir: (sessionId: string) => Promise<string | null>;
  readonly budgetChars: number;
  /** The loop's lazy layer. */
  readonly boundary: InstructionBoundary;
}

export function turnInstructions(
  services: AppServices,
  principal: Principal,
  owner: SessionOwner,
  input: {
    readonly projectId: string;
    readonly modelId?: string;
    /** The tool host the turn's tools run on, when it is not the hub's own (client, lease, SSH machine). */
    readonly host?: ToolHostPort | null;
  },
): TurnInstructions {
  const hosting = hostingOf(services);
  let opened: Promise<InstructionSource | null> | null = null;
  const open = (signal: AbortSignal): Promise<InstructionSource | null> => {
    const host = input.host ?? null;
    opened ??=
      host !== null
        ? Promise.resolve(hostInstructionSource(host, NO_USER_FILE, signal))
        : hosting.instructions === undefined
          ? Promise.resolve(null)
          : hosting.instructions(principal, input.projectId).catch(() => null);
    return opened;
  };
  const budgetChars = turnInstructionBudget(services, input.modelId);
  const startDir = (sessionId: string): Promise<string | null> => sessionFocusOf(services, owner, sessionId);
  const boundary = createLazyInstructions({
    appFolder: services.config.APP_FOLDER,
    source: (_session, signal) => open(signal),
    startDir: (session) => startDir(session.id),
    budgetChars: () => budgetChars,
    state: lazyInstructionStateOf(services),
  });
  return { open, startDir, budgetChars, boundary };
}

/** The turn's `read_instructions` tool: one section of an instruction file, read through the turn's own source. */
export function instructionToolSet(services: AppServices, instructions: TurnInstructions): ToolSet {
  return createInstructionToolSet({
    appFolder: services.config.APP_FOLDER,
    source: (_session, signal) => instructions.open(signal),
  });
}
