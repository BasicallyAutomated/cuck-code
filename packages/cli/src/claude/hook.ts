/**
 * `<command> claude hook session-start`: the project's Claude Code `SessionStart` hook (./setup.ts writes it). Claude
 * Code runs it when a session starts or resumes, with the session on stdin (`cwd`, `session_id`, `transcript_path`,
 * `source`); it names the run's transcript to this app (`registerClaudeTranscript`, with the folder's focus, so the run
 * becomes a session of the project) and answers with the person's memory block for this folder's project, as Claude
 * Code's own hook output (`session-end` only registers again, so the finished run is read at once):
 *
 *   {"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"…"}}
 *
 * It never stops Claude Code: no project, no server, no memory, or anything failing prints nothing and exits 0 (a line
 * on stderr says why). An engine run of this app's own (`<PREFIX>_ENGINE_RUN` set) already carries the block, so the
 * hook stays silent there.
 */
import { envName } from '../brand.ts';

/** Claude Code's `SessionStart` / `SessionEnd` input, as far as the hooks read it. */
export interface SessionStartInput {
  readonly cwd: string | null;
  /** Claude Code's own session id. */
  readonly sessionId: string | null;
  /** The run's transcript file (absolute, `.jsonl`). */
  readonly transcriptPath: string | null;
}

export function sessionStartInputOf(text: string): SessionStartInput {
  const text_ = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
  try {
    const parsed = JSON.parse(text) as Readonly<Record<string, unknown>> | null;
    return {
      cwd: text_(parsed?.['cwd']),
      sessionId: text_(parsed?.['session_id']),
      transcriptPath: text_(parsed?.['transcript_path']),
    };
  } catch {
    return { cwd: null, sessionId: null, transcriptPath: null };
  }
}

/** The hook's answer for `context` (null: nothing to add, so nothing is printed). */
export function sessionStartOutput(context: string | null): string | null {
  if (context === null || context.trim() === '') return null;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } });
}

/** Whether this is one of this app's own engine runs (its environment carries the marker). */
export const isEngineRun = (env: Readonly<Record<string, string | undefined>>): boolean =>
  env[envName('ENGINE_RUN')] === '1';

/** Reads all of stdin (Claude Code closes it after writing the input). Empty when there is none. */
export async function readAll(input: NodeJS.ReadableStream | undefined): Promise<string> {
  if (input === undefined) return '';
  let text = '';
  for await (const chunk of input as AsyncIterable<Buffer | string>)
    text += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
  return text;
}
