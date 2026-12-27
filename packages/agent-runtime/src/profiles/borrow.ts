/**
 * A chat session borrowing a sandbox (A2.10, § One agent runtime: "Chat can borrow a sandbox"). A chat profile has
 * no sandbox (`sandbox: 'borrowed'`); the moment a request needs one, `run_in_sandbox` starts a temporary one through
 * the host's `SandboxLender` (on a server: the runner, admitted through the machine's reservation first). The sandbox
 * stays the session's for its later turns, and `hand_sandbox_to_project` turns it into a full coding project with
 * every file the chat made in it.
 *
 * The lender is the host's: the runtime never learns runners, machines or project folders. A host without one
 * (local mode, a test) passes no tool set, and the tools are not offered.
 */
import { f, object } from '../tools/shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../tools/types.ts';
import type { AgentSession } from '../types.ts';

/** A session's borrowed sandbox as the lender reports it. */
export interface BorrowedSandbox {
  readonly sandboxId: string;
  /** Epoch milliseconds it was first started for the session. */
  readonly startedAt: number;
  /** The project it was handed to, or null while it is still the chat's temporary sandbox. */
  readonly projectId: string | null;
}

export interface SandboxExec {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
  readonly timedOut: boolean;
}

export interface SandboxLender {
  /** The session's sandbox, or null when it has borrowed none. */
  current(session: AgentSession): Promise<BorrowedSandbox | null>;
  /** The session's sandbox, started now when it has none (it may wait for the machine's admission). */
  borrow(session: AgentSession, signal: AbortSignal): Promise<{ readonly sandbox: BorrowedSandbox; started: boolean }>;
  /** Runs `command` with `sh -c` in the sandbox, in `cwd` below its work folder. */
  exec(
    session: AgentSession,
    command: string,
    options: { readonly cwd: string | null; readonly timeoutSeconds: number | null },
    signal: AbortSignal,
  ): Promise<SandboxExec>;
  /** Makes the borrowed sandbox a full project named `name`, files and all; refused when there is none. */
  handOver(session: AgentSession, name: string): Promise<{ readonly projectId: string; readonly name: string }>;
}

const runInput = object({
  command: f.string('The shell command line to run (sh -c) in the sandbox.', { min: 1, max: 20_000 }),
  cwd: f
    .string('A folder below the sandbox work folder to run it in (default the work folder).', { max: 500 })
    .optional(),
  timeout_seconds: f.integer('Stop the command after this long (default 5 minutes).', { min: 1, max: 1800 }).optional(),
});

const handInput = object({
  name: f.string('The new project name (letters, digits, dashes).', { min: 1, max: 100 }),
});

const statusInput = object({});

/** Runs a lender call, answering a thrown error as the tool's failure (its message, never a stack). */
async function guarded<T>(work: () => Promise<T>): Promise<AgentToolResult<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : 'the sandbox failed' };
  }
}

/** The `sandbox` folder for a host that can lend sandboxes. */
export function borrowedSandboxToolSet(lender: SandboxLender): ToolSet {
  return defineToolSet('sandbox', () => [
    defineTool({
      name: 'run_in_sandbox',
      description:
        "Runs a shell command in this chat's sandbox: a temporary Linux machine with the project tools installed. " +
        'The first call STARTS the sandbox (it can take a few seconds); later calls reuse it, with the files earlier ' +
        'commands left. Use it to install something, run code, or test a script. Returns the exit code and output ' +
        '(each capped; `truncated` says so). It has no network unless the server allows it, and nothing in it is a ' +
        'project until hand_sandbox_to_project.',
      input: runInput.schema,
      inputJsonSchema: runInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 2,
      target: (input) => input.command,
      async execute(context, input) {
        return guarded(async () => {
          const { sandbox, started } = await lender.borrow(context.session, context.signal);
          const result = await lender.exec(
            context.session,
            input.command,
            { cwd: input.cwd ?? null, timeoutSeconds: input.timeout_seconds ?? null },
            context.signal,
          );
          return { ...result, sandboxId: sandbox.sandboxId, startedSandbox: started };
        });
      },
    }),
    defineTool({
      name: 'sandbox_status',
      description:
        'Says whether this chat has a sandbox: none yet (run_in_sandbox starts one), a temporary one, or one ' +
        'already handed to a project (its id).',
      input: statusInput.schema,
      inputJsonSchema: statusInput.json,
      readOnly: true,
      effect: 'execute',
      tier: 2,
      target: () => 'sandbox',
      async execute(context) {
        return guarded(async () => {
          const sandbox = await lender.current(context.session);
          return sandbox === null ? { sandbox: null, note: 'no sandbox yet; run_in_sandbox starts one' } : { sandbox };
        });
      },
    }),
    defineTool({
      name: 'hand_sandbox_to_project',
      description:
        "Turns this chat's sandbox into a full coding project named `name`, with every file in it, so the work " +
        "continues in the Code tab. Refused when the chat has no sandbox. The project is the person's own.",
      input: handInput.schema,
      inputJsonSchema: handInput.json,
      readOnly: false,
      effect: 'edit',
      tier: 2,
      target: (input) => `project ${input.name}`,
      async execute(context, input) {
        return guarded(() => lender.handOver(context.session, input.name));
      },
    }),
  ]);
}
