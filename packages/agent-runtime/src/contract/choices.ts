/**
 * A person's pick on a Choices page, as a part of the session it goes back to (A2c.6; DESIGN § Front Pages › Layouts ›
 * Choices). The session proposed the options (`propose_choices`); the person picked one; the turn the pick starts
 * carries this part, so a transcript shows WHICH option was picked as data, beside the text the model reads.
 *
 * The shape is structurally the app contract's (src/api/contract/agent-parts.ts `ChoicePickPart`); a unit test holds
 * them assignable.
 */

/** The part a session's transcript carries for a pick (kind `choice_pick`). */
export interface ChoicePickPartShape {
  readonly type: 'choice_pick';
  readonly id: string;
  /** The Choices page it was picked on (`/code?choices=<choiceId>`). */
  readonly choiceId: string;
  readonly question: string;
  /** The option picked, as it was offered. */
  readonly option: {
    readonly id: string;
    readonly title: string;
    readonly description: string | null;
  };
  /** How many options there were. */
  readonly optionCount: number;
  readonly pickedAt: string;
}
