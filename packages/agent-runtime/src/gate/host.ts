/**
 * The runtime's answer to the tool host's permission requests during a turn (A2.4, A2.5, A2.14): the same gate as the
 * runtime's own tools, with the session's mode read NOW. Allow and deny rules first (a denial refuses; an allow skips
 * the prompt, never Plan's refusal and never a pending rolling-check prompt), then `decide` under the live mode:
 * `auto` asks the reviewer first, a mode that asks puts the question to the person. In Plan a `cmd.run` the planning
 * policy proves read-only runs (../planning/policy.ts › planSafeCommand), judged on the request's line: one the host
 * redacted hides part of what would run, so it never counts as read-only.
 */
import type { PermissionDecision, PermissionRequest } from '@cuckcode/tool-host/protocol';
import { decide } from '../gate.ts';
import { noteHostDenial, type HostDenialBy } from './host-denials.ts';
import { preEditViolations } from '../invariants/gate.ts';
import { openPlanFor, type Harness } from '../planning/harness.ts';
import { REDACTED } from '@cuckcode/tool-host/policy';
import { decideAction, HOST_SHELL_TOOL, planSafeCommand } from '../planning/policy.ts';
import type { TurnIo } from '../loop/io.ts';
import { effectiveMode, reviewerLedger } from '../loop/tool-step.ts';
import type { SessionWatch } from '../loop/watch.ts';
import type { RuntimePorts } from '../ports.ts';
import type { ToolRules } from '../tools/shared/rules.ts';
import type { ActionRequest, AgentSession, ToolEffect } from '../types.ts';

const EFFECT_OF_CATEGORY: Readonly<Record<PermissionRequest['category'], ToolEffect>> = {
  edit: 'edit',
  execute: 'execute',
  vcs: 'vcs',
};

export interface HostAnswerDeps {
  readonly ports: RuntimePorts;
  readonly rules: ToolRules | undefined;
  readonly current: AgentSession;
  readonly io: TurnIo;
  /** The turn's input: the reviewer's task. */
  readonly task: string;
  readonly watch: SessionWatch;
  /** The plan store and invariants: the host's own edits are held to the approved plan too (A2.24, A2.28). */
  readonly harness?: Harness;
}

export function answerHost(deps: HostAnswerDeps) {
  const { ports, rules, current, io, watch } = deps;
  return async (request: PermissionRequest, signal: AbortSignal): Promise<PermissionDecision> => {
    const action: ActionRequest = {
      sessionId: current.id,
      tool: request.tool,
      effect: EFFECT_OF_CATEGORY[request.category],
      target: request.target,
      sessionRule: request.sessionRule,
    };
    const { session: live, mode } = await effectiveMode(ports, current);
    const deny = (by: HostDenialBy, why: string): PermissionDecision => {
      noteHostDenial(current.id, request.tool, { by, why });
      return 'deny';
    };
    // A host command whose whole line the runtime can read: what plan mode may classify as read-only.
    const command = request.tool === HOST_SHELL_TOOL && !request.target.includes(REDACTED) ? request.target : undefined;
    const ruling = rules?.judge({ name: request.tool, folder: '' }, request.target) ?? 'none';
    if (ruling === 'deny') return deny('rule', `a deny rule matches ${request.target}`);
    // An edit the host is about to make is held to the open plan's approved steps and to the accepted invariants'
    // path rules, whatever the mode says (the host's request names the file it writes).
    if (deps.harness !== undefined && action.effect !== 'vcs') {
      const plan = await openPlanFor(deps.harness.planStore, ports, live);
      const isEdit = action.effect === 'edit';
      const verdict = decideAction({
        mode,
        tool: { name: request.tool, folder: '', readOnly: false },
        effect: action.effect,
        paths: isEdit ? [request.target] : [],
        plan,
        dataFolder: deps.harness.dataFolder,
        command,
      });
      if (!verdict.allow) return deny('plan', verdict.reason);
      if (isEdit) {
        const invariants = await deps.harness.invariants(live.projectId, signal);
        if (preEditViolations(invariants, [request.target], null).length > 0)
          return deny('invariant', `an accepted project rule forbids changing ${request.target}`);
      }
    }
    if (ruling === 'allow' && mode !== 'plan' && watch.escalation === null) return 'allow_once';
    // The host asks when ITS table says "ask" under the mode it holds, which can lag the session's (a host opened
    // for one turn starts in `ask`; a switch lands mid-turn). So the runtime decides under the session's mode NOW:
    // an edit in Auto-edit runs, anything in Plan but a read-only command is refused, `auto` asks the reviewer first.
    const forced = watch.escalation;
    watch.escalation = null;
    const outcome = await decide(
      mode,
      action.effect,
      { session: { ...live, mode }, task: deps.task, recent: [], action, ledger: reviewerLedger(live, ports.newId()) },
      {
        reviewer: ports.reviewer,
        clock: ports.clock,
        askPerson: (escalation, asking) => io.askPerson(action, escalation, asking),
        forcedEscalation: forced,
        memory: ports.approvals ?? null,
        planSafe: command !== undefined && planSafeCommand(command),
      },
      signal,
    );
    if (outcome.personDecision === 'deny') return deny('person', 'the person declined');
    if (outcome.personDecision !== null) return outcome.personDecision;
    return outcome.allowed ? 'allow_once' : deny('mode', `the ${mode} mode does not allow this`);
  };
}
