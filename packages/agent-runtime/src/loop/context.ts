/**
 * The visible starting context (A2.31, § Beating OpenCode › A visible starting context): a session shows what it
 * loaded at the start — instructions, the brief, memories, the handoff, the family preamble, the summary of earlier
 * turns, the tools — and how many tokens each took. The SAME function builds the system prompt the model is sent and
 * the list a person sees, so the list cannot drift from what was sent.
 */
import { estimateTokens } from '../compaction/index.ts';
import type { ModelToolSpec } from '../ports.ts';
import type { ModelFamilyProfile } from '../profiles/families.ts';
import type { AgentSession } from '../types.ts';

export type ContextKind =
  'memory' | 'recalled' | 'mode' | 'instructions' | 'brief' | 'handoff' | 'family' | 'summary' | 'tools';

/** A section a host contributes (instruction files, the project brief, the handoff note). */
export interface ContextSection {
  readonly kind: Extract<ContextKind, 'instructions' | 'brief' | 'handoff'>;
  /** What it is, for the list (`AGENTS.md`, `Where I left off`). */
  readonly label: string;
  readonly text: string;
  /** Its text goes into the visible list too (the working policy, A4g.14: the preview shows what it says). */
  readonly shown?: boolean;
  /** An instruction file cut to fit its cap or the budget (its text ends with the cut marker). */
  readonly truncated?: boolean;
}

export interface StartingContextItem {
  readonly kind: ContextKind;
  readonly label: string;
  readonly tokens: number;
  /** Its length in characters (system items add up, with their separators, to the system prompt sent). */
  readonly chars: number;
  /**
   * Where it went: the system prompt, the messages (a summary; what changes from turn to turn, sent with the turn's
   * own message) or the tool list.
   */
  readonly in: 'system' | 'messages' | 'tools';
  /** The text itself, for a section that is shown (the working policy); absent for the rest. */
  readonly text?: string;
  /** True for an instruction file that was cut to fit (the model was told where to read the rest). */
  readonly truncated?: boolean;
}

export interface StartingContext {
  readonly items: readonly StartingContextItem[];
  readonly totalTokens: number;
  readonly family: string;
}

export interface BuiltContext {
  /** Exactly the system prompt sent: the instructions and the family preamble, the same bytes every turn. */
  readonly system: string;
  /**
   * What may change from one turn to the next (the memory block, the briefs and the handoff, what was recalled), sent
   * at the head of the turn's own message; '' for none.
   */
  readonly turnContext: string;
  readonly context: StartingContext;
}

export const SECTION_SEPARATOR = '\n\n';

/** The tool list's characters as the model is sent it: each tool's name, description and input schema. */
export const toolSpecChars = (tools: readonly ModelToolSpec[]): number =>
  tools.reduce(
    (sum, tool) => sum + tool.name.length + tool.description.length + JSON.stringify(tool.inputSchema).length,
    0,
  );

export function buildStartingContext(input: {
  readonly memoryBlock: string | null;
  /** Memories recalled for this turn's input (A2.18), or null. */
  readonly recalled?: string | null;
  /** One line naming the session's current permission mode and what it allows (changes with the mode: sent per turn). */
  readonly modeLine?: string | null;
  readonly sections: readonly ContextSection[];
  readonly family: ModelFamilyProfile;
  readonly summary: string | null;
  readonly tools: readonly ModelToolSpec[];
}): BuiltContext {
  const parts: string[] = [];
  const turnParts: string[] = [];
  const items: StartingContextItem[] = [];
  const add = (
    where: 'system' | 'turn',
    kind: ContextKind,
    label: string,
    text: string,
    shown = false,
    truncated = false,
  ): void => {
    if (text === '') return;
    (where === 'system' ? parts : turnParts).push(text);
    items.push({
      kind,
      label,
      tokens: estimateTokens(text),
      chars: text.length,
      in: where === 'system' ? 'system' : 'messages',
      ...(shown ? { text } : {}),
      ...(truncated ? { truncated: true } : {}),
    });
  };
  // A vendor's or llama.cpp's prompt cache reuses a prompt up to its first changed byte, and the system prompt comes
  // before the whole conversation: one changed byte in it makes the model read every earlier turn again (2026-11-26:
  // a 120k-token chat waited 40–64 s at each new message on a local model, because the file ledger, the plan's
  // progress and the recalled memories in the system prompt changed between turns). So the system prompt holds only
  // what a session keeps (the instructions, the family preamble), and everything that may change is sent with the
  // turn's own message, after the conversation: a new turn then reads only the last turn's tail again.
  for (const section of input.sections)
    add(
      section.kind === 'instructions' ? 'system' : 'turn',
      section.kind,
      section.label,
      section.text,
      section.shown === true,
      section.truncated === true,
    );
  add('system', 'family', `Model family: ${input.family.family}`, input.family.preamble);
  if (input.modeLine !== undefined && input.modeLine !== null) add('turn', 'mode', 'Permission mode', input.modeLine);
  if (input.memoryBlock !== null) add('turn', 'memory', 'Memories', input.memoryBlock);
  if (input.recalled !== undefined && input.recalled !== null)
    add('turn', 'recalled', 'Recalled for this turn', input.recalled);
  if (input.summary !== null)
    items.push({
      kind: 'summary',
      label: 'Earlier turns, summarised',
      tokens: estimateTokens(input.summary),
      chars: input.summary.length,
      in: 'messages',
    });
  if (input.tools.length > 0) {
    const chars = toolSpecChars(input.tools);
    items.push({
      kind: 'tools',
      label: `${String(input.tools.length)} tools`,
      tokens: Math.ceil(chars / 4),
      chars,
      in: 'tools',
    });
  }
  return {
    system: parts.join(SECTION_SEPARATOR),
    turnContext: turnParts.join(SECTION_SEPARATOR),
    context: {
      items,
      totalTokens: items.reduce((sum, item) => sum + item.tokens, 0),
      family: input.family.family,
    },
  };
}

/** The host's instructions as the first section, then its other sections: one order for the turn and the list. */
export function combineSections(
  system: (session: AgentSession) => string,
  sections: ((session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]>) | undefined,
): (session: AgentSession, signal: AbortSignal) => Promise<readonly ContextSection[]> {
  return async (session, signal) => {
    const own = system(session);
    const rest = sections === undefined ? [] : await sections(session, signal);
    return own === '' ? rest : [{ kind: 'instructions', label: 'Instructions', text: own }, ...rest];
  };
}
