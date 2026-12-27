/**
 * Test seams for verify-mcp-write-scopes (./verify-mcp-write-scopes.test.ts): each MUTANT is one deliberately broken
 * decision the proof must catch. The app never sets one; `createMcpModule()` without seams has none.
 */
export type McpMutant =
  /** The first gate opens: every tool is offered whatever the connection's scopes. */
  | 'offer-all'
  /** The second gate opens: the person acts with an owner's permissions in every organisation. */
  | 'owner-permissions'
  /** An approval-needing write runs at once. */
  | 'skip-approval'
  /** Granting a scope to one connection grants it to every connection of the person. */
  | 'grant-all-connections'
  /** The boot assertion is skipped and an operator tool joins the catalogue. */
  | 'admit-operator'
  /** A connection's organisation and project limits are not applied. */
  | 'ignore-limits'
  /** get_ai_accounts passes the account through as the API answers it (its key hint included). */
  | 'pass-hint'
  /** A write scope is granted without a recent sign-in. */
  | 'no-step-up'
  /** The organisation's forbid switch is not read. */
  | 'ignore-forbid'
  /** ask_human through the inbox does not notice a dismissed ask: the call waits out its time (A4e.2). */
  | 'ask-ignores-dismissal'
  /** A resumed ask_human (with its askId) files a second inbox item for the same question (A4e.2). */
  | 'ask-files-twice'
  /** The answer given in the inbox is not routed back to the waiting call (A4e.2). */
  | 'ask-answer-unrouted';

export interface McpSeams {
  mutant?: McpMutant | undefined;
  /** How long one ask_human call waits on the inbox, and how often it looks (tests shorten both). */
  askWaitMs?: number | undefined;
  askPollMs?: number | undefined;
}
