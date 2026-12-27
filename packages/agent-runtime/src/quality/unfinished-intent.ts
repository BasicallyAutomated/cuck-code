/**
 * The unfinished-intent stop gate (backlog turn-ended-no-conclusion): a turn that ends on "Let me check…" announced a
 * next step and never did it, so the person had to send "continue". When the model stops with no tool call and its
 * last words read as an announced next step with no conclusion, the loop sends it back ONCE with a short nudge.
 *
 * Conservative on purpose: a wrong nudge costs a whole extra model call, a missed one costs what it cost before. The
 * test is pure (`endsOnUnfinishedIntent`) and only the LAST sentence counts: a question to the person, a summary, a
 * list of results or a code block at the end never matches.
 *
 * Only a step the model kept for ITSELF counts (backlog continuation-nudge-fires-on-answer-only-turns, 2026-12-09: "the
 * reviewer keeps making you continue when all you're doing is answering questions"): a last paragraph that hands the
 * next step to the person ("waiting on you", "your call", "I'll start once you approve it") or asks them something,
 * and a standing promise about later replies ("I'll keep answers short from here"), are a finished reply. A step of its
 * own announced "meanwhile" is still its own.
 */
import type { AgentSession } from '../types.ts';
import { PASS, type StopGatePort, type StopVerdict } from './ports.ts';

/** What the model is told: one line, the way a person would say it. */
export const UNFINISHED_INTENT_NUDGE = 'You ended on a next step without doing it: do it, or conclude.';

/** An announced next step at the start of the last sentence: "Let me…", "I'll now…", "Next, I will…". */
const INTENT_START =
  /^(?:(?:ok(?:ay)?|so|now|next|first|then|alright|great|good|meanwhile|in the meantime)[,:]?\s+)*(?:let me|let['’]s|i['’]ll|i will|i['’]m going to|i am going to|i['’]m about to|i need to|i should|i want to)\b/i;

/** Sentences that start like an intention and are not one: an offer, a refusal, a sign-off. */
const NOT_AN_INTENT =
  /\b(?:let me know|let us know|i['’]ll (?:leave|stop|wait|be here)|i will (?:leave|stop|wait|not|never)|i won['’]t|i['’]ll not|if you (?:want|like|need|prefer))\b/i;

/** Words that mean the text reached a conclusion somewhere: such a turn is a reply, not an interrupted investigation. */
const CONCLUSION =
  /\b(?:in summary|to summari[sz]e|summary|in short|in conclusion|to sum up|tl;?dr|root cause|all done|all set|done\.|i(?:['’]ve| have) (?:fixed|finished|completed|made|added|updated|found))\b/i;

/** What the person does that a handed-over step waits for. */
const PERSON_ACTS =
  '(?:say|said|approve|approved|decide|give|answer|reply|confirm|pick|choose|send|tell|press|ok|okay|want|like|are ready)';

/** Words that hand the next step to the person (or to someone who reports back): the step is theirs, not dropped. */
const HANDS_OVER = new RegExp(
  '\\b(?:waiting (?:on|for) (?:you|your)|awaiting your|your (?:call|go|decision|answer|approval|word)|over to you|up to you|' +
    'ready when you are|say (?:go|the word)|give the word|reports? back|' +
    `(?:as soon as|once|when|after|whenever|until|if) you(?:['’]ve)? ${PERSON_ACTS})\\b`,
  'iu',
);

/** A standing promise about later replies, not a step: "I'll keep each answer to one line from here". */
const STANDING = /\b(?:from (?:here|now)(?: on)?|going forward|next time|in future|each time)\b/iu;

/** The last sentence starts on a step of the model's own taken while the person decides ("Meanwhile, let me…"). */
const MEANWHILE = /^(?:meanwhile|in the meantime)\b/iu;

const MAX_INTENT_CHARS = 300;

const stripMarks = (text: string): string => text.replace(/[*_`~\s]+$/u, '').replace(/^[*_`~\s]+/u, '');

/** The last sentence of the last paragraph (a line break ends a sentence; a list item or a table row is not one). */
function lastSentence(text: string): string | null {
  const lastLine = text.trimEnd().split('\n').at(-1) ?? '';
  if (/^\s*(?:[-*+•]\s|\d+[.)]\s|\||>|#)/u.test(lastLine)) return null;
  const line = stripMarks(lastLine);
  const parts = line.split(/(?<=[.!?…])\s+(?=[A-Z"'“‘(])/u);
  return stripMarks(parts.at(-1) ?? '');
}

/** The last paragraph (after the last blank line). */
const lastParagraph = (text: string): string =>
  text
    .trimEnd()
    .split(/\n\s*\n/u)
    .at(-1) ?? '';

/** The reply hands the next step to the person: its last paragraph says so, or asks them something. */
function handsOver(body: string, sentence: string): boolean {
  if (MEANWHILE.test(sentence)) return false;
  if (STANDING.test(sentence)) return true;
  const paragraph = lastParagraph(body);
  return HANDS_OVER.test(paragraph) || /\?(?=\s|$)/u.test(paragraph);
}

/** Whether `text`'s last words announce a next step the model never took, with no conclusion before them. */
export function endsOnUnfinishedIntent(text: string): boolean {
  const body = text.trim();
  if (body === '' || body.endsWith('```')) return false;
  const sentence = lastSentence(body);
  if (sentence === null || sentence === '' || sentence.length > MAX_INTENT_CHARS) return false;
  if (sentence.endsWith('?') || sentence.endsWith('!')) return false;
  if (CONCLUSION.test(body)) return false;
  if (handsOver(body, sentence)) return false;
  // A trailing colon or ellipsis promises what comes next ("Let me check the config:", "Checking the logs…").
  if (/[:…]$|\.\.\.$/u.test(sentence)) return !NOT_AN_INTENT.test(sentence);
  return INTENT_START.test(sentence) && !NOT_AN_INTENT.test(sentence);
}

/** Turns already nudged: once a turn, whatever the gates' own return count says. Bounded: old ids fall out. */
const MAX_REMEMBERED_TURNS = 200;

/**
 * The gate (switch `stopGate`, with the done gate it belongs beside). Not asked past the person's stop: a turn whose
 * signal aborted passes. A turn parked on a card or a question never reaches the stop gates (the loop ends it first).
 * `enabled` is the host's own switch for the turn's session (a project's "unfinishedWork" protection; absent: on):
 * off, the gate passes and says nothing.
 */
export function unfinishedIntentGate(enabled?: (session: AgentSession) => Promise<boolean>): StopGatePort {
  const nudged = new Set<string>();
  return {
    id: 'unfinished',
    switch: 'stopGate',
    async atStop(input): Promise<StopVerdict> {
      if (input.signal.aborted || nudged.has(input.turnId)) return PASS;
      if (!endsOnUnfinishedIntent(input.lastText)) return PASS;
      if (enabled !== undefined && !(await enabled(input.session))) return PASS;
      nudged.add(input.turnId);
      if (nudged.size > MAX_REMEMBERED_TURNS) {
        const oldest = nudged.values().next().value;
        if (oldest !== undefined) nudged.delete(oldest);
      }
      return {
        verdict: 'return',
        check: 'the reply ended on a next step it did not take',
        message: UNFINISHED_INTENT_NUDGE,
      };
    },
  };
}
