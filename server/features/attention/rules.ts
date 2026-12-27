/**
 * The inbox's rules as one object (A2b.7), so the proof can run every check against the real rules and again
 * against a mutant per rule: each mutant must fail its own check and no other check may pass for the wrong reason.
 */
export interface AttentionRules {
  /** Filing the same source again changes nothing (one row per person and source). */
  readonly dedupe: boolean;
  /** The badge counts open items the person has not read; false counts every open item, read or not. */
  readonly badgeCountsUnreadOnly: boolean;
  /** Reading and dismissing are written; false forgets them (the next list shows them as before). */
  readonly remember: boolean;
  /** Reads go through the person's own scope; false reads without it (everyone's rows). */
  readonly scoped: boolean;
  /** An approval that was decided leaves the inbox (its item is resolved at the next sync). */
  readonly resolveDecided: boolean;
}

export const ATTENTION_RULES: AttentionRules = {
  dedupe: true,
  badgeCountsUnreadOnly: true,
  remember: true,
  scoped: true,
  resolveDecided: true,
};

/** How far back a finished or failed turn is news (days); older ones are history, not attention. */
export const FINISHED_WINDOW_DAYS = 3;
/** The most items one read returns. */
export const MAX_ITEMS = 100;
