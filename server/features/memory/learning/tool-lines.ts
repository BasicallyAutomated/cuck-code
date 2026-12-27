/**
 * What the learner reads of a turn's tool calls (cc/memlane, 2026-11-20): every tool's NAME as before, plus each
 * FAILED call (its key arguments and its error, trimmed) and the retry that then WORKED (what changed). Never a tool's
 * output: a failed call's message is the tool's own refusal or error, not its data, and a worked call says only that
 * it worked. That is how an agent learns: before this
 * the learner saw only `(used tools: run_on_machine)` and every lesson died with the turn.
 *
 * The machines a turn's calls named (`machineId`) are collected too, so a note about one of them anchors to it.
 * Everything here passes the secret scan (../../../core/secrets/text-scan.ts) before it reaches the extractor: a key
 * argument or an error that carries a token is redacted to its marker.
 */
import type { Step, Turn } from '@cuckcode/agent-runtime';
import { redactSecretsInText, SecretNames } from '../../../core/secrets/text-scan.ts';

/** How much of an error a lesson keeps (the message's start says what failed). */
export const ERROR_CHARS = 300;

/** The arguments a lesson names (which machine, which mode, where): never a command, a body or a file's text. */
const KEY_ARGS = ['machineId', 'shell', 'direct', 'folder', 'mode', 'targetId'] as const;
const VALUE_CHARS = 80;

type ToolStep = Extract<Step, { kind: 'tool' }>;

export interface TurnTools {
  /** The lines the learner reads (failed calls and the retries that worked), already scanned for secrets. */
  readonly lines: readonly string[];
  /** Every tool the turn used, by name. */
  readonly tools: readonly string[];
  /** Every machine id the turn's calls named. */
  readonly machineIds: readonly string[];
}

function argsOf(input: unknown): Readonly<Record<string, string | boolean | number>> {
  const out: Record<string, string | boolean | number> = {};
  if (typeof input !== 'object' || input === null) return out;
  const record = input as Readonly<Record<string, unknown>>;
  for (const key of KEY_ARGS) {
    const value = record[key];
    if (typeof value === 'boolean' || typeof value === 'number') out[key] = value;
    else if (typeof value === 'string' && value !== '') out[key] = value.slice(0, VALUE_CHARS);
  }
  return out;
}

/** `run_on_machine`'s three ways to run (its input decides): what a lesson about it most needs to say. */
function modeOf(name: string, args: Readonly<Record<string, unknown>>): string | null {
  if (name !== 'run_on_machine') return typeof args['mode'] === 'string' ? args['mode'] : null;
  return args['shell'] === true ? 'shell' : args['direct'] === true ? 'direct' : 'tool';
}

function describe(name: string, args: Readonly<Record<string, string | boolean | number>>): string {
  const machine = typeof args['machineId'] === 'string' ? ` on ${args['machineId']}` : '';
  const mode = modeOf(name, args);
  const rest = Object.entries(args)
    .filter(([key]) => key !== 'machineId')
    .map(([key, value]) => `${key}=${String(value)}`);
  const extras = [...(mode === null ? [] : [`mode ${mode}`]), ...rest];
  return `${name}${machine}${extras.length === 0 ? '' : ` [${extras.join(', ')}]`}`;
}

/** What a call's failure says, or null when it did not fail. A person's or the gate's "no" is not a lesson. */
function failureOf(step: ToolStep): string | null {
  const outcome = step.outcome;
  if (!outcome.ok) {
    if (outcome.reason === 'refused' && outcome.refusal !== undefined) return null;
    return `${outcome.reason}: ${outcome.message}`;
  }
  // A command that ran and exited non-zero failed too: its exit code says so (its output is never read).
  const exit = (outcome.value as { readonly exitCode?: unknown } | null)?.exitCode;
  return typeof exit === 'number' && exit !== 0 ? `exit code ${String(exit)}` : null;
}

function changed(
  before: Readonly<Record<string, string | boolean | number>>,
  after: Readonly<Record<string, string | boolean | number>>,
): string {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => key !== 'machineId');
  const diffs = keys
    .filter((key) => before[key] !== after[key])
    .map((key) => `${key}=${after[key] === undefined ? '(unset)' : String(after[key])}`);
  return diffs.length === 0 ? 'nothing in its arguments' : diffs.join(', ');
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The tool lines of one turn, in order: each failed call, and a call of the same tool that then worked. */
export function turnTools(turn: Pick<Turn, 'steps'>, names: SecretNames = new SecretNames()): TurnTools {
  const lines: string[] = [];
  const tools = new Set<string>();
  const machines = new Set<string>();
  /** The last failed call of each tool, waiting for a retry that works. */
  const failed = new Map<string, Readonly<Record<string, string | boolean | number>>>();
  for (const step of turn.steps) {
    if (step.kind !== 'tool') continue;
    const name = step.call.name;
    tools.add(name);
    const args = argsOf(step.call.input);
    if (typeof args['machineId'] === 'string') machines.add(args['machineId']);
    const failure = failureOf(step);
    if (failure !== null) {
      const message = flat(failure);
      const cut = message.length <= ERROR_CHARS ? message : `${message.slice(0, ERROR_CHARS - 1)}…`;
      lines.push(`(tool failed: ${describe(name, args)}: ${cut})`);
      failed.set(name, args);
      continue;
    }
    const before = failed.get(name);
    if (before === undefined) continue;
    failed.delete(name);
    lines.push(`(tool worked: ${describe(name, args)} after it failed; changed: ${changed(before, args)})`);
  }
  const scanned = lines.map((line) => redactSecretsInText(line, names).text);
  return { lines: scanned, tools: [...tools], machineIds: [...machines] };
}
