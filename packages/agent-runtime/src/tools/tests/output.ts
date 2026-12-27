/**
 * Agent-friendly runner output (lane HYGIENE, A5.49; switch `runnerOutput`, tier A): a long test or command output
 * reaches the model as a SUMMARY, grep-able `ERROR <reason>` lines, its first and last lines, and the path of a file
 * holding the whole output, instead of a wall of text the model reads past (the long-running C-compiler harness:
 * short output, ERROR lines, a log to grep). ./run.ts shapes a test job's listing, ../shell/output.ts a command's.
 *
 * The switch reaches the tools through the host extension `RUNNER_OUTPUT`, which a server attaches to the session's
 * ports (server/features/quality/lanes/hygiene-ports.ts). No extension, the switch off, short output, or a log that
 * could not be kept where the session reads files: the answer exactly as it was before round two.
 */
import type { AgentSession } from '../../types.ts';
import type { RuntimePorts } from '../../ports.ts';
import { hostExtension, hostExtensionOf } from '../agents/extension.ts';

export interface RunnerOutputPort {
  /** The session's `runnerOutput` switch, read at each call (a project's change applies at the next one). */
  enabled(session: AgentSession): Promise<boolean>;
  /**
   * Keeps the whole output in a file in the session's scratch folder, written by the HOST itself, never through the
   * tool host (a log is not an edit the person should be asked about). Its path as the session's tools name it, or
   * null when it could not be kept. `saveRunnerLog` then checks the session's own tool host can see it (a session on
   * a worker's lease reads another machine's files).
   */
  saveLog(session: AgentSession, name: string, text: string): Promise<string | null>;
}

export const RUNNER_OUTPUT = hostExtension<RunnerOutputPort>('runnerOutput');

/** Output up to this many lines is passed through as it is. */
export const SHAPE_OVER_LINES = 60;
/** And at most this many characters. */
export const SHAPE_OVER_CHARS = 6_000;
export const HEAD_LINES = 15;
export const TAIL_LINES = 30;
export const MAX_ERROR_LINES = 20;
/** At most this many lines in a shaped answer's `output` (head, the gap line, tail). */
export const SHAPED_MAX_LINES = HEAD_LINES + 1 + TAIL_LINES;

// eslint-disable-next-line no-control-regex -- ANSI colour codes in runner output are exactly what this strips
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

export const stripAnsi = (text: string): string => text.replace(ANSI, '');

/** Lines of `text`, colour codes stripped, a trailing newline not counted as a line. */
export function linesOf(text: string): readonly string[] {
  const clean = stripAnsi(text).replace(/\r\n?/g, '\n');
  const lines = clean.split('\n');
  return lines.at(-1) === '' ? lines.slice(0, -1) : lines;
}

/** Whether `text` is long enough to shape. */
export const isLong = (text: string): boolean =>
  text.length > SHAPE_OVER_CHARS || linesOf(text).length > SHAPE_OVER_LINES;

/** Lines that say something failed, across the runners this app meets (vitest, jest, node:test, pytest, cargo, tsc). */
const FAILURE =
  /(\berror\b|\bErr(or)?:|\bfail(ed|ure|ing)?\b|\bFAIL\b|^\s*not ok\b|✗|×|✖|Traceback \(most recent call last\)|AssertionError|panicked at|\bE\s{3}|^\s*E\s+\w|TS\d{4}:)/i;
/** Lines that only LOOK like failures (a summary with zero, a passing count). */
const NOT_FAILURE = /\b0 (failed|errors?|failures?)\b|\bfailed: 0\b|# fail 0\b|\bno errors?\b|\bwithout errors?\b/i;

/** The grep-able `ERROR <reason>` lines of an output (deduplicated, in order, at most `MAX_ERROR_LINES`). */
export function errorLines(text: string): readonly string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of linesOf(text)) {
    const line = raw.trim();
    if (line === '' || !FAILURE.test(line) || NOT_FAILURE.test(line)) continue;
    const reason = (line.length > 200 ? `${line.slice(0, 197)}...` : line).replace(/^ERROR\s+/, '');
    if (seen.has(reason)) continue;
    seen.add(reason);
    out.push(`ERROR ${reason}`);
    if (out.length >= MAX_ERROR_LINES) break;
  }
  return out;
}

/** The first `HEAD_LINES` and last `TAIL_LINES` lines, with one line saying how many were left out. */
export function headAndTail(text: string, logPath: string | null): string {
  const lines = linesOf(text);
  if (lines.length <= HEAD_LINES + TAIL_LINES) return lines.join('\n');
  const gap = lines.length - HEAD_LINES - TAIL_LINES;
  return [
    ...lines.slice(0, HEAD_LINES),
    `… ${String(gap)} lines not shown${logPath === null ? '' : ` (all of it: ${logPath})`} …`,
    ...lines.slice(-TAIL_LINES),
  ].join('\n');
}

/**
 * A deterministic `--fast` sample: `fraction` of `files` (at least one when there are any), the same files for the
 * same `seed`, spread over the list rather than its head. For a quick signal before the full run, never as proof.
 */
export function fastSample(files: readonly string[], fraction: number, seed: string): readonly string[] {
  if (files.length === 0) return [];
  const share = Math.min(1, Math.max(0, fraction));
  const count = Math.max(1, Math.round(files.length * share));
  const score = (path: string): number => {
    // FNV-1a over seed + path: stable across runs and machines.
    let hash = 0x811c9dc5;
    for (const char of `${seed}\u0000${path}`) {
      hash ^= char.codePointAt(0) ?? 0;
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash;
  };
  return [...new Set(files)]
    .sort((a, b) => score(a) - score(b) || a.localeCompare(b))
    .slice(0, count)
    .sort();
}

/** The session's runner-output port when its switch is on; null (shape nothing) otherwise or on any failure. */
export async function runnerOutputOn(ports: RuntimePorts, session: AgentSession): Promise<RunnerOutputPort | null> {
  const port = hostExtensionOf(ports, RUNNER_OUTPUT);
  if (port === null) return null;
  const on = await port.enabled(session).catch(() => false);
  return on ? port : null;
}

/**
 * Keeps the whole output through the port, then asks the session's OWN tool host for the file (a read, never asked
 * about): a log the session cannot read (the hub wrote it, the session's files are on a worker's lease or in another
 * tree) is no log. Its path, or null: the caller then answers the output as it was, never a shortened answer with no
 * way to the rest.
 */
export async function saveRunnerLog(
  ports: RuntimePorts,
  port: RunnerOutputPort,
  session: AgentSession,
  name: string,
  text: string,
): Promise<string | null> {
  const host = ports.toolHost;
  if (host === null) return null;
  const safe = name.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60) || 'output';
  const path = await port.saveLog(session, safe, stripAnsi(text)).catch(() => null);
  if (path === null) return null;
  const seen = await host
    .call({ tool: 'fs.stat', input: { path } }, { signal: new AbortController().signal })
    .catch(() => null);
  return seen?.ok === true && seen.output.kind === 'file' ? path : null;
}
