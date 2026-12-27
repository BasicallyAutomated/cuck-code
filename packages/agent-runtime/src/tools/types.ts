/**
 * The runtime's tool shape and per-folder registration. A tool is a name the model calls, its whole description, a
 * Standard Schema for its input (zod 4, valibot and arktype schemas already are one, so the package depends on none
 * of them) plus the JSON Schema the model sees, whether it only reads, its tier, and `execute`.
 *
 * Tools register PER FOLDER: `tools/<folder>/index.ts` exports one `ToolSet`, and the catalogue lists the folders in
 * its `@gen:tools` region (./catalogue.ts). A lane owns its folder and adds one line there, so no two lanes edit the
 * same list. `@cuckcode/memory`'s four tools come in through the `memory` folder unchanged.
 */
import type { BuiltinSkill } from '../skills/builtin.ts';
import type { Harness } from '../planning/harness.ts';
import type { InferOutput, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema, RuntimePorts } from '../ports.ts';
import type {
  AgentSession,
  ApprovalReason,
  LedgerContext,
  MachineCallReason,
  Part,
  PersonDecision,
  ToolEffect,
  ToolTier,
} from '../types.ts';
import type { QualitySwitchKey } from '../quality/switches.ts';
import type { MachineProbe } from '../done/index.ts';

export type { InferOutput, StandardSchemaV1 } from '@cuckcode/memory';

/** What a tool run gets from the runtime. */
export interface AgentToolContext {
  readonly session: AgentSession;
  readonly ports: RuntimePorts;
  readonly ledger: LedgerContext;
  readonly signal: AbortSignal;
  /** Adds a part to the turn's transcript (a plan, a command card, a question). */
  readonly emitPart: (part: Part) => void;
  /**
   * Puts a CHANGED action of this same tool (a new target line) through the session's gate again: the deny and allow
   * rules, the mode, `auto`'s reviewer (its screens first), the person under Ask first. For a tool that learns while
   * it runs that it must do something other than what was approved (a machine that turns out to take only a shell).
   * True: it may. Absent (a bare test, a host-gated tool): the tool must refuse rather than do the other thing.
   */
  readonly gateAgain?: (target: string) => Promise<boolean>;
  /**
   * Asks the PERSON about one thing this call is about to do, whatever the session's mode: Bypass, Auto's reviewer
   * and allow rules never answer it (a stored credential's first use in a session: credentials/). `target` is the
   * card's line, `reason` why it is asked. Absent (a bare test, a host with nobody to ask): the tool must refuse.
   */
  readonly askPerson?: (target: string, reason: string) => Promise<PersonDecision>;
  /**
   * The turn the call runs in (round two, A5.44: `finish_task` judges the turn's own change and shares its returns
   * with the done gate). Absent in a bare test.
   */
  readonly turn?: TurnView;
}

/** What a tool may know about the turn it runs in. */
export interface TurnView {
  readonly id: string;
  /** Files the turn changed so far (the loop's own list, never the working tree's). */
  changedPaths(): readonly string[];
  /** Tool steps the turn has taken so far (this call not counted). */
  toolSteps(): number;
  /**
   * The checks this turn ran that succeeded, oldest first (HW.14): a reachability-shaped command (curl, wget, nc,
   * ping, ssh, /dev/tcp …) through `run_command` (machine null: this host) or a machine tool (its `machineOf`).
   * Absent in a bare test: `finish_task` then sees none.
   */
  probes?(): readonly MachineProbe[];
}

/** What a tool's `prepare` gets: enough to look things up, nothing to act with. */
export interface AgentToolPrepareContext {
  readonly session: AgentSession;
  readonly ports: RuntimePorts;
  readonly signal: AbortSignal;
}

/**
 * A tool's answer. `withheld` (not allowed to see it) and `gap` (the data is not there) say why something is absent,
 * so a model never reads an empty answer as "there were none".
 */
export type AgentToolResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly reason: ApprovalReason | MachineCallReason | 'withheld' | 'gap' | 'refused' | 'invalid' | 'failed';
      readonly message: string;
    };

export interface AgentTool<S extends StandardSchemaV1 = StandardSchemaV1, T = unknown> {
  /** Stable snake_case name the model calls (`read_file`, `recall_memory`). */
  readonly name: string;
  /** The whole interface the model sees: units, caveats and what it does NOT do go here. */
  readonly description: string;
  readonly input: S;
  readonly inputJsonSchema: JsonSchema;
  /** A read runs in every mode and never asks; anything else goes through the gate with its `effect`. */
  readonly readOnly: boolean;
  /** What a non-read tool does (ignored when `readOnly`). */
  readonly effect: ToolEffect;
  readonly tier: ToolTier;
  /**
   * Who decides whether it may run: `runtime` (default) puts it through the runtime's gate; `host` means it is one
   * tool-host call whose host gate decides (and asks back through `ToolHostPort.onPermissionRequest`, which the
   * runtime answers with the same gate), so the action is never decided twice.
   */
  readonly gatedBy?: 'runtime' | 'host';
  /**
   * Who decides for THIS call, when it depends on the input (optional; overrides `gatedBy`): `screenshot_page` is one
   * tool-host call for a page in the sandbox, but its `screen: true` branch never reaches the host (it captures a leased
   * worker's screen through the server), so that branch is decided by the runtime's gate under the session's mode.
   */
  gatedByOf?(input: InferOutput<S>): 'runtime' | 'host';
  /** The folder it registered from (set by `defineToolSet`). */
  readonly folder: string;
  /**
   * Whether THIS session is offered the tool at all (optional; default: every session the runtime serves). A tool
   * left out is neither listed to the model nor run for it (`offeredTools`): a worker a parent named is never offered
   * the tools that direct workers (../subagents/tools.ts). It must still refuse in `execute` for a host that lists
   * tools another way.
   */
  offeredTo?(session: Pick<AgentSession, 'id' | 'subagent'>): boolean;
  /**
   * Resolves the call's effective input BEFORE the gate (optional): what will actually run, so the gate, the
   * approval card and the transcript name it (a machine that takes no tool calls: its command runs as a shell, and
   * the target says so). The gate decides on what this returns; it must never hide what the call does.
   */
  prepare?(context: AgentToolPrepareContext, input: InferOutput<S>): Promise<InferOutput<S>>;
  /** One line for the gate and the transcript: the file, the command line, the URL. */
  target(input: InferOutput<S>): string;
  /**
   * The machine the call acts on, for EVERY tool that reaches one (`run_on_machine`, `ssh_read`/`ssh_run`, the trees
   * and fleet tools): what it answers is that machine's words, and an action (not a read) on ANOTHER machine after it
   * goes past the cross-machine check (../gate/cross-machine.ts). A tool with a `machineId`/`targetId`/`treeId` input
   * that leaves it out is caught by tests/unit/machines/cross-machine.test.ts (unless it only reads the server's own
   * records: `list_machines`, `open_ssh_lease`).
   */
  machineOf?(input: InferOutput<S>): string | null;
  /**
   * With `machineOf`: its answer is the SERVER's own (a wipe's outcome, a saved note's id), not the machine's words, so
   * it is not noted as that machine's output; an action through it is still checked.
   */
  readonly answeredByServer?: true;
  /**
   * Round two (../quality/switches.ts): the quality switch it belongs to. While that switch is off the tool is not
   * offered at all (a turn, a Claude Code run's lent tools): every switch off is the code before round two, tool list
   * included. Absent: always offered.
   */
  readonly qualitySwitch?: QualitySwitchKey;
  /**
   * Root-relative files this tool writes as the HARNESS's own record (`mark_passing`'s evidence in the acceptance
   * list): never a change of the agent's, so the approved plan's scope watch leaves them out.
   */
  readonly ownWrites?: readonly string[];
  execute(context: AgentToolContext, input: InferOutput<S>): Promise<AgentToolResult<T>>;
}

/** Any tool, whatever its schema (what the catalogue holds). */
export type AnyAgentTool = AgentTool;

/** What a folder's tools are made from: the runtime's ports, and the host's schema → JSON Schema conversion. */
export interface ToolSetContext {
  readonly ports: RuntimePorts;
  /** Converts a Standard Schema to the JSON Schema the model sees (zod: `z.toJSONSchema`); used by adapters. */
  readonly jsonSchemaOf: (schema: StandardSchemaV1) => JsonSchema;
  /** The runtime's harness (the plan store, invariants, verifier): the planning folder writes the plan the gate reads. */
  readonly harness?: Harness;
}

/** One folder's tools. `create` returns none when the port it needs is missing (no memory → no memory tools). */
export interface ToolSet {
  readonly folder: string;
  create(context: ToolSetContext): readonly AnyAgentTool[];
  /**
   * The built-in skills this folder brings: the procedure for using its tools, offered exactly when the set is
   * (../skills/builtin.ts). Absent or empty: none.
   */
  readonly builtinSkills?: readonly BuiltinSkill[];
}

/** Declares a folder's set; each tool it creates is stamped with the folder name. */
export function defineToolSet(
  folder: string,
  create: (context: ToolSetContext) => readonly Omit<AnyAgentTool, 'folder'>[],
): ToolSet {
  return {
    folder,
    create: (context) => create(context).map((tool): AnyAgentTool => ({ ...tool, folder })),
  };
}

/** Types a tool against its own schema and widens it for the catalogue. */
export function defineTool<S extends StandardSchemaV1, T>(
  tool: Omit<AgentTool<S, T>, 'folder'>,
): Omit<AnyAgentTool, 'folder'> {
  return tool;
}
