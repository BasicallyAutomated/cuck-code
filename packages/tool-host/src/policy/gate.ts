/**
 * The permission gate: for each call, allowed, denied, or "ask the controller" — by the permission mode
 * (../protocol/permissions.ts has the table), the command allow/deny lists and the rules the user allowed for the
 * session. One gate per host session; the server side of a sandbox and a local host (the CLI, the desktop app)
 * use the same class.
 */
import { ToolFailure, toolError, type ToolError } from '../protocol/errors.ts';
import type {
  AskableCategory,
  DenialReason,
  PermissionDecision,
  PermissionMode,
  PermissionRequest,
} from '../protocol/permissions.ts';
import { PERMISSION_DECISIONS } from '../protocol/permissions.ts';
import { TOOL_CATEGORIES, type ToolCall, type ToolName } from '../protocol/tools.ts';
import type { AuditDecision } from './audit.ts';
import { CommandPolicy, denialMessage, sessionRuleFor } from './commands.ts';

export type AskController = (request: PermissionRequest, signal: AbortSignal) => Promise<PermissionDecision>;

export interface GateOptions {
  readonly mode?: PermissionMode;
  /** `bypass` must be enabled per host (default false: switching to it fails). */
  readonly allowBypass?: boolean;
  readonly commands?: CommandPolicy;
  /** Who answers "ask" (the user, through the controller). Without one, asking means denying (`no_prompt`). */
  readonly ask?: AskController;
  readonly newRequestId?: () => string;
}

export type Verdict =
  | { readonly allowed: true; readonly decision: AuditDecision }
  | { readonly allowed: false; readonly decision: AuditDecision; readonly error: ToolError };

/** What the gate shows the user about a call: one line. */
export interface CallSummary {
  readonly target: string;
  readonly cwd?: string;
  /** cmd.run / test.run: the command line (deny list, allow list, session rules). */
  readonly command?: string;
  /**
   * The in-process caller has proved this `cmd.run` only reads (the runtime's safe-command classifier, which this
   * package cannot import): plan mode lets it run. Ignored for every other tool and mode; the deny list still comes first.
   */
  readonly planSafe?: boolean;
}

function denied(reason: DenialReason, message: string): Verdict {
  return {
    allowed: false,
    decision: reason === 'user' ? 'deny' : 'policy',
    error: toolError('permission_denied', message, { reason }),
  };
}

let requestCounter = 0;

export class PermissionGate {
  #mode: PermissionMode;
  readonly #allowBypass: boolean;
  readonly #commands: CommandPolicy;
  #ask: AskController | undefined;
  readonly #newRequestId: () => string;
  /** "Allow for this session" rules: every edit, these vcs tools, these command prefixes, terminals. */
  readonly #session = { edits: false, tools: new Set<ToolName>(), commands: [] as string[] };

  constructor(options: GateOptions = {}) {
    this.#allowBypass = options.allowBypass ?? false;
    this.#commands = options.commands ?? new CommandPolicy();
    this.#ask = options.ask;
    this.#newRequestId =
      options.newRequestId ??
      (() => {
        requestCounter += 1;
        return `perm-${String(requestCounter)}`;
      });
    this.#mode = 'ask';
    this.setMode(options.mode ?? 'ask');
  }

  get mode(): PermissionMode {
    return this.#mode;
  }

  get commands(): CommandPolicy {
    return this.#commands;
  }

  /** Throws `permission_denied` for `bypass` on a host that does not allow it. */
  setMode(mode: PermissionMode): void {
    if (mode === 'bypass' && !this.#allowBypass) {
      throw new ToolFailure('permission_denied', 'bypass mode is not enabled on this host', { reason: 'policy' });
    }
    this.#mode = mode;
  }

  setAsk(ask: AskController | undefined): void {
    this.#ask = ask;
  }

  /** The session rules so far (for display; `commands` are prefixes like `pnpm test:*`). */
  sessionRules(): {
    readonly edits: boolean;
    readonly tools: readonly ToolName[];
    readonly commands: readonly string[];
  } {
    return { edits: this.#session.edits, tools: [...this.#session.tools], commands: [...this.#session.commands] };
  }

  /**
   * Decides on one call. `grant`: an in-process caller already holds the user's consent for exactly this call
   * (a server applying the hunks the user accepted); never available over the wire.
   */
  async decide(call: ToolCall, summary: CallSummary, signal: AbortSignal, grant = false): Promise<Verdict> {
    const category = TOOL_CATEGORIES[call.tool];
    // The deny list holds in every mode, bypass and grants included.
    const hit = summary.command === undefined ? null : this.#commands.deniedBy(summary.command);
    if (hit !== null) {
      return { allowed: false, decision: 'policy', error: toolError('command_denied', denialMessage(hit)) };
    }
    if (category === 'read' || category === 'session') return { allowed: true, decision: 'mode' };
    if (grant) return { allowed: true, decision: 'grant' };
    if (this.#mode === 'plan' && call.tool === 'cmd.run' && summary.planSafe === true) {
      return { allowed: true, decision: 'mode' };
    }
    if (this.#mode === 'plan') return denied('plan_mode', 'plan mode: nothing is changed or run');
    if (this.#mode === 'bypass') return { allowed: true, decision: 'mode' };
    if (category === 'edit' && this.#mode === 'acceptEdits') return { allowed: true, decision: 'mode' };
    if (this.#sessionAllows(call.tool, category, summary)) return { allowed: true, decision: 'rule' };
    if (!this.#ask) return denied('no_prompt', 'the action needs permission and nobody can be asked');
    const rule = this.#ruleFor(call.tool, category, summary);
    const request: PermissionRequest = {
      requestId: this.#newRequestId(),
      callId: call.id,
      tool: call.tool,
      category,
      target: summary.target,
      ...(summary.cwd === undefined ? {} : { cwd: summary.cwd }),
      sessionRule: rule,
      options: PERMISSION_DECISIONS,
    };
    const decision = await this.#ask(request, signal);
    // The answerer may be the person, a rule or the plan: it says no, never WHO; the runtime says who
    // (packages/agent-runtime/src/gate/host-denials.ts).
    if (decision === 'deny') return denied('user', 'the action was refused when asked');
    if (decision === 'allow_session') this.#remember(call.tool, category, rule);
    return { allowed: true, decision };
  }

  #sessionAllows(tool: ToolName, category: AskableCategory, summary: CallSummary): boolean {
    if (category === 'edit') return this.#session.edits;
    if (summary.command !== undefined) return this.#commands.allowed(summary.command, this.#session.commands);
    return this.#session.tools.has(tool);
  }

  #ruleFor(tool: ToolName, category: AskableCategory, summary: CallSummary): string {
    if (category === 'edit') return 'edits';
    if (summary.command !== undefined) return sessionRuleFor(summary.command);
    return tool;
  }

  #remember(tool: ToolName, category: AskableCategory, rule: string): void {
    if (category === 'edit') this.#session.edits = true;
    else if (rule.endsWith(':*')) this.#session.commands.push(rule);
    else this.#session.tools.add(tool);
  }
}
