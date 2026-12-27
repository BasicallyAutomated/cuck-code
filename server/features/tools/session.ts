/**
 * What a server code session's runtime gets from this folder on every turn (A2.9, A2.17):
 *
 *  - THE WORKING POLICY (A4g.14): first, always, for every session — speed first or thorough as the project's
 *    `settings.testPolicy` says (@cuckcode/agent-runtime's `workingPolicySection`, the one source the CLI's local
 *    mode and the Build Program template read too). Its text is shown in the starting-context list.
 *  - INSTRUCTION FILES: the project's `AGENTS.md`, `CLAUDE.md`, unconditional rules files, the nested files of each
 *    folder down to the session's focus, and `CLAUDE.local.md`, in Claude Code's precedence (`loadInstructionSet`),
 *    one starting-context section each, each starting with its path (and, nested, the folder it applies under). A
 *    file cut to fit is marked in its text and flagged `truncated`; files that did not fit are listed by path. The
 *    rest (nested files, conditional rules) load lazily when the work reaches them (../sessions/instructions.ts).
 *    A hub-hosted session reads them from the project's folder on the hub (the hosting's `instructions`), so a turn
 *    that needs no tool never starts a sandbox; a session whose tools run elsewhere (the person's machine, a worker
 *    lease, an SSH machine) reads them through its tool host. The server has no user-level file.
 *  - THE MODEL AND EFFORT the person picked (`/model`, `/effort`), carried by each message, handed to the loop.
 *  - WRITTEN TOOLS: one registry per server process, so a tool written in one turn is still offered in the next (a
 *    runtime is built per turn). A written tool runs only on the code workspace's host, whose processes are the
 *    project's runner sandbox (server/features/code/workspace.ts); anything else, an in-process host included, refuses.
 */
import {
  DEFAULT_TEST_POLICY,
  workingPolicySection,
  type ContextSection,
  type ModelChoice,
  type TestPolicy,
} from '@cuckcode/agent-runtime';
import {
  createWrittenTools,
  loadInstructionSet,
  renderInstructionFile,
  renderOmitted,
  type InstructionSource,
  type ToolSet,
} from '@cuckcode/agent-runtime/tools';
import type { HostInfo } from '../../../packages/tool-host/src/protocol/messages.ts';
import type { AppServices } from '../../core/module.ts';
import { CODE_HOST_NAME } from '../code/workspace.ts';

/** True only for the code workspace's host: its commands run in the project's sandbox, never in this process. */
export const isCodeSandboxHost = (host: HostInfo): boolean => host.name === CODE_HOST_NAME && host.platform === 'linux';

type WrittenTools = ReturnType<typeof createWrittenTools>;
interface WrittenEntry {
  readonly tools: WrittenTools;
  reserved: ReadonlySet<string>;
}
const written = new WeakMap<AppServices, WrittenEntry>();

/** The process's written-tool registry; `setReserved` adds a runtime's built-in names (never shadowed). */
export function writtenToolsOf(services: AppServices): {
  readonly toolset: ToolSet;
  readonly sessionTools: WrittenTools['sessionTools'];
  /** Every session's written tools (A5.6: the candidates a person reviews and promotes). */
  readonly written: WrittenTools['written'];
  /** The built-in names seen so far (a promoted tool never takes one). */
  reserved(): ReadonlySet<string>;
  setReserved(names: Iterable<string>): void;
} {
  let entry = written.get(services);
  if (entry === undefined) {
    const holder: { entry: WrittenEntry | null } = { entry: null };
    const created: WrittenEntry = {
      reserved: new Set(),
      tools: createWrittenTools({
        appFolder: services.config.APP_FOLDER,
        isSandboxHost: isCodeSandboxHost,
        reservedNames: () => holder.entry?.reserved ?? new Set(),
      }),
    };
    holder.entry = created;
    entry = created;
    written.set(services, entry);
  }
  const held = entry;
  return {
    toolset: held.tools.toolset,
    sessionTools: held.tools.sessionTools,
    written: held.tools.written,
    reserved: () => held.reserved,
    setReserved(names) {
      held.reserved = new Set([...held.reserved, ...names]);
    },
  };
}

/** Where a session's instruction loading starts and how much it may load (../sessions/instructions.ts). */
export interface InstructionShape {
  /** The session's start folder (its focus), root-relative; null: the root. */
  readonly startDir?: () => Promise<string | null>;
  /** The session's total instruction budget in characters (`instructionBudget` of the model's context window). */
  readonly budgetChars?: number;
}

/**
 * The session's opening sections: the working policy first (A4g.14), then the instruction files (none when the
 * project's folder cannot be read). `appFolder` is the server's APP_FOLDER, whose `rules/*.md` count as rules files.
 * `policy` reads the project's setting; absent or failing, the default (speed first): no session starts without it.
 */
export function instructionSections(
  open: (() => Promise<InstructionSource | null>) | null,
  appFolder: string,
  policy?: () => Promise<TestPolicy>,
  shape: InstructionShape = {},
): () => Promise<readonly ContextSection[]> {
  return async () => {
    const mode = (await policy?.().catch(() => DEFAULT_TEST_POLICY)) ?? DEFAULT_TEST_POLICY;
    const opening: readonly ContextSection[] = [workingPolicySection(mode)];
    const source = open === null ? null : await open().catch(() => null);
    if (source === null) return opening;
    const startDir = (await shape.startDir?.().catch(() => null)) ?? null;
    const set = await loadInstructionSet(source, {
      appFolder,
      startDir,
      ...(shape.budgetChars === undefined ? {} : { budgetChars: shape.budgetChars }),
    }).catch(() => null);
    if (set === null) return opening;
    const omitted = renderOmitted(set.omitted);
    return [
      ...opening,
      ...set.files.map((file) => ({
        kind: 'instructions' as const,
        label: file.path,
        text: renderInstructionFile(file),
        ...(file.truncated === true ? { truncated: true } : {}),
      })),
      ...(omitted === ''
        ? []
        : [{ kind: 'instructions' as const, label: 'Instruction files not loaded', text: omitted }]),
    ];
  };
}

/** The loop's `modelChoice` for one message: what it carried, else the router's choice. */
export function messageChoice(choice: Partial<ModelChoice>): () => ModelChoice {
  const fixed: ModelChoice = { modelId: choice.modelId ?? null, effort: choice.effort ?? null };
  return () => fixed;
}
