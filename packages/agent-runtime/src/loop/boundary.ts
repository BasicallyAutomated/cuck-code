/**
 * What reaches a session between steps (A2.22, A2.23; DESIGN § Tests that never block the agent, § Agents talking
 * to each other): a background test's result, a peer's message, "main moved". The host answers `boundary(session)`
 * with text blocks it has already rendered (a peer's message inside its untrusted envelope). They ride in the user
 * message that opens the turn or carries a round's tool results, so they arrive at a step boundary and never in the
 * middle of a tool call. A host that fails delivers nothing this time; the turn carries on.
 */
import type { ModelContent } from '../ports.ts';
import type { AgentSession } from '../types.ts';

/**
 * Asked at every step boundary: the texts to hand the model now (empty: nothing arrived). `after` names the tools the
 * round just ran (empty at the turn's opening), so a host can tell real work from talk (A2.23's chatter guard).
 */
export type BoundaryFn = (
  session: AgentSession,
  signal: AbortSignal,
  after: readonly string[],
) => Promise<readonly string[]>;

/** Appends what `boundary` hands over to `content` (the user message about to be sent); `ran`: the round's calls. */
export async function deliverAtBoundary(
  boundary: BoundaryFn | undefined,
  session: AgentSession,
  signal: AbortSignal,
  ran: readonly { readonly name: string }[],
  content: ModelContent[],
): Promise<void> {
  if (boundary === undefined) return;
  let texts: readonly string[];
  try {
    texts = await boundary(
      session,
      signal,
      ran.map((call) => call.name),
    );
  } catch {
    return;
  }
  for (const text of texts) if (text.trim() !== '') content.push({ type: 'text', text });
}
