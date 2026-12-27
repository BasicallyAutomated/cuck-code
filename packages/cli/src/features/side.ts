/**
 * A side question, `/btw <question>` (A5.15): ask something without derailing the work. It runs in its OWN throwaway
 * session with no tools and no permission to change anything, is told the last of the conversation so it can answer
 * "what did that error mean?", and leaves no trace in the main session: nothing is added to its transcript, its
 * context or its record. It may run while a turn is in progress.
 */
import type { TranscriptEntry } from '../sessions.ts';

const RECENT_ENTRIES = 6;
const ENTRY_CHARS = 700;

const clip = (text: string): string => (text.length > ENTRY_CHARS ? `${text.slice(0, ENTRY_CHARS)}…` : text);

export function sideQuestionPrompt(transcript: readonly TranscriptEntry[], question: string): string {
  const recent = transcript
    .slice(-RECENT_ENTRIES)
    .map((entry) => `${entry.role === 'user' ? 'Person' : 'Assistant'}: ${clip(entry.text)}`)
    .join('\n\n');
  return [
    'This is a side question from the person, asked while you work on something else. Answer it briefly from the conversation below and what you know. You cannot read files, run anything or change anything here, and this exchange is not added to the main conversation. If the answer needs the project itself, say what to ask the main session instead.',
    recent === ''
      ? '(The main conversation has not started.)'
      : `The main conversation so far, most recent last:\n\n${recent}`,
    `Side question: ${question}`,
  ].join('\n\n');
}

export interface SideDeps {
  /** Runs one prompt in a new session with no tools; its reply text, or why it failed. */
  readonly ask: (prompt: string) => Promise<{ readonly text: string; readonly error: string | null }>;
}

export type SideOutcome =
  { readonly kind: 'answer'; readonly text: string } | { readonly kind: 'failed'; readonly reason: string };

export async function sideQuestion(
  deps: SideDeps,
  transcript: readonly TranscriptEntry[],
  question: string,
): Promise<SideOutcome> {
  const reply = await deps.ask(sideQuestionPrompt(transcript, question));
  if (reply.error !== null) return { kind: 'failed', reason: reply.error };
  const text = reply.text.trim();
  return text === '' ? { kind: 'failed', reason: 'empty answer' } : { kind: 'answer', text };
}
