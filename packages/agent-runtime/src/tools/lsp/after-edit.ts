/**
 * Diagnostics after the agent's edits, on by default (A5.4; PARITY "Built-in LSP integration giving diagnostics to
 * the model by default"). When a step changed files (`ToolStep.changed`: an edit's paths) and the session's tool host
 * announces `lsp.diagnostics`, the runtime asks the host for those files' diagnostics as they are NOW and puts them
 * beside the step's result, so the model's next look at its own edit already says "this broke line 7".
 *
 * Only errors and warnings ride along, at most `MAX_PROBLEMS` lines, and a file no server checks says so. A host
 * turns it off for a session's ports with `attachHostExtension(ports, LSP_SETTINGS, { diagnosticsAfterEdits: false })`.
 * It never fails the step: a host without the tool, a refused or failed call, all leave the step exactly as it was.
 */
import type { LspDiagnosticsOutput } from '@cuckcode/tool-host/protocol';
import type { ToolStep } from '../../loop/tool-step.ts';
import type { RuntimePorts } from '../../ports.ts';
import { hostExtension, hostExtensionOf } from '../agents/extension.ts';

export interface LspSettings {
  /** Default true. */
  readonly diagnosticsAfterEdits: boolean;
  /** How long to wait for the server, in ms (default 5000). */
  readonly waitMs?: number;
}

/** The setting a host attaches to its ports (absent: on). */
export const LSP_SETTINGS = hostExtension<LspSettings>('lsp.settings');

export const MAX_PROBLEMS = 30;
const MAX_FILES = 50;
const DEFAULT_WAIT_MS = 5_000;

/** What rides beside an edit's result. */
export interface EditDiagnostics {
  /** One line per problem: `src/a.ts:7:30 error TS2345 Argument of type …`. */
  readonly problems: readonly string[];
  readonly errors: number;
  readonly warnings: number;
  /** Files no language server checks (nothing was checked there). */
  readonly unchecked: readonly string[];
  /** Files the server had not finished checking when the wait ran out. */
  readonly pending: readonly string[];
  /** More problems than `MAX_PROBLEMS`. */
  readonly truncated: boolean;
}

export function summarize(output: LspDiagnosticsOutput): EditDiagnostics {
  // Errors are listed before warnings (round two, A5.44): past the cap, a warning never hides an error.
  const errorLines: string[] = [];
  const warningLines: string[] = [];
  let truncated = false;
  const unchecked: string[] = [];
  const pending: string[] = [];
  for (const file of output.files) {
    if (file.server === null) unchecked.push(file.path);
    else if (!file.settled) pending.push(file.path);
    if (file.truncated) truncated = true;
    for (const item of file.diagnostics) {
      if (item.severity !== 'error' && item.severity !== 'warning') continue;
      const code = item.code === null ? '' : ` ${item.source === 'typescript' ? 'TS' : ''}${item.code}`;
      (item.severity === 'error' ? errorLines : warningLines).push(
        `${file.path}:${String(item.range.start.line)}:${String(item.range.start.column)} ${item.severity}${code} ${item.message.split('\n')[0] ?? ''}`.slice(
          0,
          400,
        ),
      );
    }
  }
  const all = [...errorLines, ...warningLines];
  if (all.length > MAX_PROBLEMS) truncated = true;
  return {
    problems: all.slice(0, MAX_PROBLEMS),
    errors: errorLines.length,
    warnings: warningLines.length,
    unchecked,
    pending,
    truncated,
  };
}

/** The step, with its changed files' diagnostics beside its result when the host has a language server. */
export async function withEditDiagnostics(step: ToolStep, ports: RuntimePorts, signal: AbortSignal): Promise<ToolStep> {
  const settings = hostExtensionOf(ports, LSP_SETTINGS);
  if (settings?.diagnosticsAfterEdits === false) return step;
  const host = ports.toolHost;
  if (host === null || step.decision === 'refused' || !step.outcome.ok || step.changed.length === 0) return step;
  try {
    const hello = await host.hello();
    if (!hello.tools.includes('lsp.diagnostics')) return step;
    const result = await host.call(
      {
        tool: 'lsp.diagnostics',
        input: { paths: [...new Set(step.changed)].slice(0, MAX_FILES), waitMs: settings?.waitMs ?? DEFAULT_WAIT_MS },
      },
      { signal },
    );
    if (!result.ok) return step;
    const diagnostics = summarize(result.output);
    return { ...step, outcome: { ok: true, value: { result: step.outcome.value, diagnostics } } };
  } catch {
    return step;
  }
}
