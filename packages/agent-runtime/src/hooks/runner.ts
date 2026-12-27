/**
 * The hook runner (A5.2): runs one hook's command and reads its answer as a `HookVerdict`. Hooks are code from a
 * project, so they run ONLY where the project's own commands run, the sandbox or a leased machine, never in the hub's
 * process: the host hands the runner a `HookSandbox` that says where it is, and anything that is not a sandbox (the
 * hub's own processes, or none at all) is refused before a command starts.
 *
 * The protocol is Claude Code's, so a hook written for it works here:
 *
 *  - input: one JSON object on stdin (`hook_event_name`, `session_id`, `cwd`, `tool_name`, `tool_input`,
 *    `tool_response`, `prompt`, `source`, `last_assistant_message`);
 *  - exit 0: no opinion, unless stdout is JSON: our own verdict (`decision`, `reason`, `context`, `updatedInput`) or
 *    Claude Code's (`decision: "block"`, `hookSpecificOutput.permissionDecision`, `additionalContext`,
 *    `updatedInput`, `continue: false` + `stopReason`). Plain stdout of a SessionStart or UserPromptSubmit hook is
 *    context for the model;
 *  - exit 2: a blocking error, stderr is the reason (a PreToolUse hook denies the call, PostToolUse / Stop /
 *    UserPromptSubmit block);
 *  - any other exit, a crash or a timeout: no opinion, recorded; a `required` PreToolUse hook then denies (fails closed).
 */
import {
  acceptsDecision,
  type HookEvent,
  type HookInput,
  type HookPort,
  type HookSpec,
  type HookVerdict,
} from '../contract/hooks.ts';
import { matchesTool } from './matcher.ts';

/** What runs a hook's command (structurally a tool host's `HostProcesses`). */
export interface HookProcesses {
  run(spec: {
    readonly command: string;
    readonly cwd: string;
    readonly env: Readonly<Record<string, string>>;
    readonly stdin?: string;
    readonly signal: AbortSignal;
    readonly onOutput: (stream: 'stdout' | 'stderr', chunk: Uint8Array | string) => void;
  }): Promise<{ readonly exitCode: number | null; readonly signal: string | null }>;
}

export interface HookSandbox {
  /** Where the commands run. Only `sandbox` and `leased` run hooks; `hub` (this server's own machine) never does. */
  readonly where: 'sandbox' | 'leased' | 'hub';
  readonly processes: HookProcesses;
  /** The scrubbed environment commands get there (never the hub's). */
  readonly env: Readonly<Record<string, string>>;
}

export type HookOutcome = 'ran' | 'timeout' | 'crashed';

export interface HookRunRecord {
  readonly hookId: string;
  readonly event: HookEvent;
  readonly sessionId: string;
  readonly projectId: string;
  readonly verdict: HookVerdict;
  readonly outcome: HookOutcome;
  readonly durationMs: number;
  readonly at: number;
  /** Why it counted as no opinion (its exit, the timeout, "not a sandbox"); null when it answered. */
  readonly detail: string | null;
}

export interface HookRunnerOptions {
  /** The project's sandbox, ensured; null when it has none (the hook is then not run). */
  readonly sandbox: (projectId: string, signal: AbortSignal) => Promise<HookSandbox | null>;
  readonly clock: { now(): number };
  /** Every run, for the session's activity and the audit (failures here never fail the hook). */
  readonly onRun?: (record: HookRunRecord) => void | Promise<void>;
}

const MAX_OUTPUT = 64 * 1024;
const NO_OPINION: HookVerdict = { decision: 'continue', reason: null, context: null };

/** The hook's stdin: Claude Code's field names. */
export function hookStdin(input: HookInput): string {
  const base = { hook_event_name: input.event, session_id: input.sessionId, project_id: input.projectId, cwd: '.' };
  switch (input.event) {
    case 'PreToolUse':
      return JSON.stringify({ ...base, tool_name: input.call.name, tool_input: input.call.input });
    case 'PostToolUse':
      return JSON.stringify({
        ...base,
        tool_name: input.call.name,
        tool_input: input.call.input,
        tool_response: input.output,
        tool_ok: input.ok,
      });
    case 'Stop':
      return JSON.stringify({ ...base, turn_id: input.turnId, last_assistant_message: input.lastText });
    case 'SessionStart':
      return JSON.stringify({ ...base, source: input.source });
    case 'UserPromptSubmit':
      return JSON.stringify({ ...base, prompt: input.prompt });
  }
}

const BLOCKING: Readonly<Record<HookEvent, HookVerdict['decision']>> = {
  PreToolUse: 'deny',
  PostToolUse: 'block',
  Stop: 'block',
  UserPromptSubmit: 'block',
  SessionStart: 'continue',
};

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);

/** A JSON answer, ours or Claude Code's, as a verdict; null when it is neither. */
function jsonVerdict(event: HookEvent, raw: Record<string, unknown>): HookVerdict | null {
  const specific = (
    typeof raw['hookSpecificOutput'] === 'object' && raw['hookSpecificOutput'] !== null ? raw['hookSpecificOutput'] : {}
  ) as Record<string, unknown>;
  const context = text(raw['context']) ?? text(specific['additionalContext']);
  const updated = 'updatedInput' in raw ? raw['updatedInput'] : specific['updatedInput'];
  const extra = updated === undefined ? {} : { updatedInput: updated };
  if (raw['continue'] === false)
    return { decision: BLOCKING[event], reason: text(raw['stopReason']) ?? 'a hook stopped this', context, ...extra };
  const permission = specific['permissionDecision'];
  if (permission === 'allow' || permission === 'deny' || permission === 'ask')
    return {
      decision: permission,
      reason: text(specific['permissionDecisionReason']) ?? text(raw['reason']),
      context,
      ...extra,
    };
  const decision = raw['decision'];
  if (decision === 'approve') return { decision: 'allow', reason: text(raw['reason']), context, ...extra };
  if (decision === 'block')
    return {
      decision: BLOCKING[event] === 'continue' ? 'continue' : 'block',
      reason: text(raw['reason']),
      context,
      ...extra,
    };
  if (decision === 'continue' || decision === 'allow' || decision === 'deny' || decision === 'ask')
    return { decision, reason: text(raw['reason']), context, ...extra };
  if (decision === undefined) return { decision: 'continue', reason: null, context, ...extra };
  return null;
}

/** What a finished command said, as a verdict (`problem`: why it is no opinion). */
export function readVerdict(
  event: HookEvent,
  exitCode: number | null,
  stdout: string,
  stderr: string,
): { readonly verdict: HookVerdict; readonly problem: string | null } {
  if (exitCode === 2) {
    const decision = BLOCKING[event];
    return {
      verdict: { decision, reason: stderr.trim() === '' ? 'a hook refused this' : stderr.trim(), context: null },
      problem: null,
    };
  }
  if (exitCode !== 0) {
    return {
      verdict: NO_OPINION,
      problem: `exit ${String(exitCode)}${stderr.trim() === '' ? '' : `: ${stderr.trim().slice(0, 500)}`}`,
    };
  }
  const out = stdout.trim();
  const plainContext = event === 'SessionStart' || event === 'UserPromptSubmit';
  if (out.startsWith('{')) {
    try {
      const parsed = JSON.parse(out) as unknown;
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const verdict = jsonVerdict(event, parsed as Record<string, unknown>);
        if (verdict === null) return { verdict: NO_OPINION, problem: 'its JSON answer has an unknown decision' };
        return acceptsDecision(event, verdict.decision)
          ? { verdict, problem: null }
          : {
              verdict: { ...verdict, decision: 'continue' },
              problem: `${verdict.decision} is not an answer to ${event}`,
            };
      }
    } catch {
      // Not JSON after all: plain text below.
    }
  }
  return { verdict: plainContext && out !== '' ? { ...NO_OPINION, context: out } : NO_OPINION, problem: null };
}

function failClosed(hook: HookSpec, reason: string): HookVerdict {
  return hook.required && hook.event === 'PreToolUse'
    ? { decision: 'deny', reason: `the required hook ${hook.id} could not answer (${reason})`, context: null }
    : NO_OPINION;
}

/** `HookPort.run` over the project's sandbox. */
export function createHookRunner(options: HookRunnerOptions): HookPort['run'] {
  return async (hook, input, signal) => {
    const started = options.clock.now();
    const record = (verdict: HookVerdict, outcome: HookOutcome, detail: string | null): HookVerdict => {
      const run: HookRunRecord = {
        hookId: hook.id,
        event: hook.event,
        sessionId: input.sessionId,
        projectId: input.projectId,
        verdict,
        outcome,
        durationMs: Math.max(0, options.clock.now() - started),
        at: started,
        detail,
      };
      void Promise.resolve(options.onRun?.(run)).catch(() => undefined);
      return verdict;
    };
    const sandbox = await options.sandbox(input.projectId, signal).catch(() => null);
    if (sandbox === null || (sandbox.where !== 'sandbox' && sandbox.where !== 'leased')) {
      const why = sandbox === null ? 'the project has no sandbox' : 'not a sandbox: hooks never run on the hub';
      return record(failClosed(hook, why), 'crashed', why);
    }
    const timer = new AbortController();
    const timeout = setTimeout(() => {
      timer.abort();
    }, hook.timeoutMs);
    const onAbort = (): void => {
      timer.abort();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    const out = { stdout: '', stderr: '' };
    const decoder = { stdout: new TextDecoder(), stderr: new TextDecoder() };
    try {
      const exit = await sandbox.processes.run({
        command: hook.command,
        cwd: '.',
        env: sandbox.env,
        stdin: hookStdin(input),
        signal: timer.signal,
        onOutput: (stream, chunk) => {
          if (out[stream].length >= MAX_OUTPUT) return;
          out[stream] += typeof chunk === 'string' ? chunk : decoder[stream].decode(chunk, { stream: true });
        },
      });
      if (timer.signal.aborted && !signal.aborted)
        return record(failClosed(hook, `timed out after ${String(hook.timeoutMs)} ms`), 'timeout', 'timed out');
      if (exit.exitCode === null)
        return record(failClosed(hook, `killed by ${exit.signal ?? 'a signal'}`), 'crashed', 'killed');
      const { verdict, problem } = readVerdict(hook.event, exit.exitCode, out.stdout, out.stderr);
      if (problem !== null && exit.exitCode !== 0) return record(failClosed(hook, problem), 'crashed', problem);
      return record(verdict, 'ran', problem);
    } catch (error) {
      const why = error instanceof Error ? error.message : 'the hook failed';
      return record(failClosed(hook, why), 'crashed', why);
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', onAbort);
    }
  };
}

/** A `HookPort` from a list of the project's ENABLED hooks and a runner. */
export function createHookPort(
  list: (projectId: string, event: HookEvent) => Promise<readonly HookSpec[]>,
  run: HookPort['run'],
): HookPort {
  return { hooksFor: list, run };
}

/** The hooks of `event` that watch `tool` (all of them for the events without a tool). */
export async function hooksWatching(
  port: HookPort,
  projectId: string,
  event: HookEvent,
  tool: { readonly name: string; readonly folder: string } | null,
): Promise<readonly HookSpec[]> {
  // A listing that fails throws: the caller decides (a PreToolUse refuses the call rather than skip a required hook).
  const all = await port.hooksFor(projectId, event);
  return tool === null ? all : all.filter((hook) => matchesTool(hook.matcher, tool));
}
