/**
 * Headless mode (`-p "<prompt>"`): one turn, no terminal UI, never a question — CI-friendly. The output format:
 *
 *  - `text` (default): the reply's text (markdown) on stdout as it streams; problems on stderr.
 *  - `json`: one object on stdout at the end (`HeadlessResult`).
 *  - `stream-json`: one JSON object per line as things happen (`HeadlessEvent`), the last one the result.
 *
 * The exit code says how it ended (./exit.ts). In `ask` mode an action that needs permission stops the turn before
 * it runs and exits 3, naming the rule that would allow it (`--allowedTools`), since nobody can be asked.
 */
import type { MessagePart, StreamLifecycleEvent } from '../../sdk/src/index.ts';
import type { CallEvent, ToolResult } from '../../tool-host/src/protocol/tools.ts';
import type { PermissionRequest } from '../../tool-host/src/protocol/permissions.ts';
import type { OutputFormat } from './args.ts';
import { say } from './copy.ts';
import { EXIT, type ExitCode } from './exit.ts';
import { standingPrompt } from './features/session.ts';
import type { Runtime } from './runtime.ts';
import { driveTurn, TurnRecorder, type TurnSnapshot } from './turn.ts';
import { recordTurn } from './transcript.ts';
import { turnUsage } from './usage.ts';
import { failedForNoKey } from './engine/vendor-keys.ts';

export type ResultSubtype = 'success' | 'error' | 'stopped' | 'max_turns' | 'permission_needed';

/** The `json` output, and the last `stream-json` line. */
export interface HeadlessResult {
  readonly type: 'result';
  readonly subtype: ResultSubtype;
  readonly isError: boolean;
  readonly exitCode: ExitCode;
  /** What `--resume` takes. */
  readonly sessionId: string;
  /** The reply's text (markdown). */
  readonly result: string;
  /** The reply's parts: plan, file edits, commands, test runs, checkpoints, tool calls. */
  readonly parts: readonly MessagePart[];
  /** Agent steps (tool requests). */
  readonly steps: number;
  readonly durationMs: number;
  /** The model that answered (a real engine), or null (the mock, or a turn that never reached one). */
  readonly model: string | null;
  readonly usage: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costMicros: number | null;
  } | null;
  /** The action that needed permission (`permission_needed`). */
  readonly permission: {
    readonly tool: string;
    readonly action: string;
    readonly target: string;
    readonly rule: string;
  } | null;
  readonly error: { readonly code: string; readonly message: string } | null;
  /** The folder the tools ran in (a `--mock` workspace is a temporary folder). */
  readonly root: string;
}

/** One `stream-json` line. */
export type HeadlessEvent =
  | {
      readonly type: 'init';
      readonly sessionId: string;
      readonly root: string;
      readonly mode: string;
      readonly model: string | null;
      readonly toolsets: readonly string[];
      readonly mock: boolean;
    }
  | { readonly type: 'text'; readonly delta: string }
  | { readonly type: 'part'; readonly index: number; readonly part: MessagePart }
  | { readonly type: 'tool_use'; readonly id: string; readonly tool: string; readonly input: unknown }
  | { readonly type: 'tool_output'; readonly id: string; readonly stream: 'stdout' | 'stderr'; readonly data: string }
  | {
      readonly type: 'tool_result';
      readonly id: string;
      readonly tool: string;
      readonly ok: boolean;
      readonly error: { readonly code: string; readonly message: string } | null;
    }
  | HeadlessResult;

export interface HeadlessIo {
  readonly stdout: { write(text: string): unknown };
  readonly stderr: { write(text: string): unknown };
  /** Ctrl+C / SIGINT. */
  readonly signal?: AbortSignal;
  /** The environment (which model keys it has); default the process's. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** The `--allowedTools` entry that would allow `request` (what the error tells the user). */
export function ruleFor(request: PermissionRequest): string {
  if (request.category === 'execute') return `${request.tool}(${request.sessionRule})`;
  return request.tool;
}

function subtypeOf(snapshot: TurnSnapshot): ResultSubtype {
  switch (snapshot.status) {
    case 'completed':
      return 'success';
    case 'max-turns':
      return 'max_turns';
    case 'permission':
      return 'permission_needed';
    case 'stopped':
      return 'stopped';
    case 'error':
    case 'running':
      return 'error';
  }
}

export function exitCodeOf(snapshot: TurnSnapshot): ExitCode {
  switch (snapshot.status) {
    case 'completed':
      return EXIT.ok;
    case 'max-turns':
      return EXIT.maxTurns;
    case 'permission':
      return EXIT.permission;
    case 'stopped':
      return EXIT.interrupted;
    case 'error':
    case 'running':
      return snapshot.error?.code === 'unauthorized' ? EXIT.auth : EXIT.failed;
  }
}

export function resultOf(snapshot: TurnSnapshot, runtime: Runtime): HeadlessResult {
  const exitCode = exitCodeOf(snapshot);
  const needed = snapshot.permissionNeeded;
  const parts = (snapshot.message?.parts ?? snapshot.parts).filter((part): part is MessagePart => part !== undefined);
  return {
    type: 'result',
    subtype: subtypeOf(snapshot),
    isError: exitCode !== EXIT.ok,
    exitCode,
    sessionId: runtime.session.record.id,
    result: snapshot.message?.content ?? snapshot.text,
    parts,
    steps: snapshot.steps,
    durationMs: Math.max(0, (snapshot.endedAt ?? Date.now()) - snapshot.startedAt),
    model: runtime.connection.mock ? null : (snapshot.message?.model ?? null),
    usage: snapshot.usage,
    permission:
      needed === null
        ? null
        : { tool: needed.tool, action: needed.category, target: needed.target, rule: ruleFor(needed) },
    error: snapshot.error === null ? null : { code: snapshot.error.code, message: snapshot.error.message },
    root: runtime.root,
  };
}

/** The one line a failed run leaves on stderr (text and json alike). */
export function problemOf(snapshot: TurnSnapshot, maxTurns: number | null): string | null {
  const needed = snapshot.permissionNeeded;
  switch (snapshot.status) {
    case 'completed':
      return null;
    case 'permission':
      return needed === null
        ? null
        : say('errors.permissionNeeded', {
            action: say(`permission.actions.${needed.category}`),
            target: needed.target,
            rule: ruleFor(needed),
          });
    case 'max-turns':
      return say('errors.maxTurns', { turns: maxTurns ?? snapshot.steps });
    case 'stopped':
      return say('tui.cancelled');
    case 'error':
    case 'running':
      return say('errors.turnFailed', { message: snapshot.error?.message ?? '' });
  }
}

export async function runHeadless(
  runtime: Runtime,
  prompt: string,
  format: OutputFormat,
  io: HeadlessIo,
): Promise<ExitCode> {
  const line = (event: HeadlessEvent) => io.stdout.write(`${JSON.stringify(event)}\n`);
  const streaming = format === 'stream-json';
  for (const notice of runtime.notices) io.stderr.write(`${notice}\n`);
  if (streaming) {
    line({
      type: 'init',
      sessionId: runtime.session.record.id,
      root: runtime.root,
      mode: runtime.local.mode,
      model: runtime.model,
      toolsets: runtime.local.rules.toolsets,
      mock: runtime.connection.mock,
    });
  }
  const stopObserving = streaming
    ? runtime.local.observe((id: string, tool: string, result: ToolResult) => {
        line({
          type: 'tool_result',
          id,
          tool,
          ok: result.ok,
          error: result.ok ? null : { code: result.error.code, message: result.error.message },
        });
      })
    : () => undefined;
  const text = { written: false };
  const recorder = new TurnRecorder(prompt);
  const finished = await driveTurn({
    client: runtime.connection.client,
    sessionId: runtime.session.session.id,
    prompt,
    content: standingPrompt(runtime.extras, runtime.local, prompt),
    local: runtime.local,
    recorder,
    modelId: runtime.model,
    effort: runtime.effort,
    maxTurns: runtime.options.maxTurns,
    headless: true,
    ...(io.signal === undefined ? {} : { signal: io.signal }),
    onText: (delta) => {
      if (format === 'text') {
        io.stdout.write(text.written ? delta : delta.replace(/^\n+/, ''));
        text.written = true;
      } else if (streaming) line({ type: 'text', delta });
    },
    onEvent: (event: StreamLifecycleEvent) => {
      if (!streaming) return;
      if (event.type === 'message.part') line({ type: 'part', index: event.index, part: event.part });
      if (event.type === 'tool.request')
        line({ type: 'tool_use', id: event.call.id, tool: event.call.tool, input: event.call.input });
    },
    onToolEvent: (callId: string, event: CallEvent) => {
      if (streaming && event.kind === 'output')
        line({ type: 'tool_output', id: callId, stream: event.stream, data: event.data });
    },
  });
  stopObserving();
  await recordTurn(runtime, finished);
  const usage =
    finished.usage ??
    (runtime.connection.mock
      ? null
      : await turnUsage(runtime.connection.client, {
          projectId: runtime.session.session.projectId,
          sessionId: runtime.session.session.id,
          startedAt: finished.startedAt,
          endedAt: finished.endedAt ?? Date.now(),
        }));
  const snapshot = { ...finished, usage };
  const result = resultOf(snapshot, runtime);
  if (result.model !== null && runtime.model !== null && result.model !== runtime.model)
    io.stderr.write(`${say('slash.modelFellBack', { wanted: runtime.model, used: result.model })}\n`);
  if (format === 'text' && text.written) io.stdout.write('\n');
  if (format !== 'text') line(result);
  const problem = problemOf(snapshot, runtime.options.maxTurns);
  // No key at all reads as "No account can pay for this work." from the router: say what to set instead.
  const noKey = failedForNoKey(snapshot.status, runtime.connection.mock, io.env ?? process.env);
  if (problem !== null) io.stderr.write(`${noKey ? say('errors.noModelKey') : problem}\n`);
  return result.exitCode;
}
