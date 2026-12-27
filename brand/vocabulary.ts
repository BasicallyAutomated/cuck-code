/**
 * The brand pack's vocabulary (A1.14; docs/design/DESIGN.md § Naming styles): the product's own words in both
 * naming styles, in ONE data file. `cuck` is the joke (suggestive, never explicit); `standard` is the plain wording
 * for work use. Both always exist: tests/unit/copy/naming-styles.test.ts fails the build when a term lacks either.
 *
 * The copy catalog's `vocab` module is this table (src/copy/en/vocab.ts), so a sentence says `{agent}` through
 * the style layer instead of hard-coding a word. The owner edits the final list: an edit here is a strings-only change.
 * `{appName}` is filled from the brand like in every other string.
 *
 * Commands are not here: they live in packages/ui/src/commands/definitions.ts (an id and one alias per style).
 * Spanish and Portuguese ship `standard` only until someone writes their versions.
 */
export interface StyledTerm {
  readonly cuck: string;
  readonly standard: string;
}

export const VOCABULARY = {
  /** The module's own name: the brand name in cuck style, plain "Code" in standard (or the owner's choice). */
  module: { cuck: '{appName}', standard: 'Code' },
  agent: { cuck: 'the Bull', standard: 'the agent' },
  subagents: { cuck: 'the Boys', standard: 'subagents' },
  chooseModel: { cuck: 'Pick your bull', standard: 'Choose a model' },
  startSession: { cuck: 'Invite', standard: 'New session' },
  watchMode: { cuck: 'Watch mode', standard: 'Live view' },
  permissionRequest: { cuck: 'Consent request', standard: 'Permission request' },
  killSwitch: { cuck: 'Safeword', standard: 'Stop everything' },
  bypassMode: { cuck: 'Hall pass', standard: 'Bypass' },
  reviewer: { cuck: 'the Chaperone', standard: 'the reviewer' },
  supervisor: { cuck: 'the Wingman', standard: 'the supervisor' },
  checkpoints: { cuck: 'Aftercare', standard: 'Checkpoints' },
  memory: { cuck: 'Pillow talk', standard: 'Memory' },
  machines: { cuck: 'The Neighbourhood', standard: 'Machines' },
} as const satisfies Readonly<Record<string, StyledTerm>>;

export type VocabularyKey = keyof typeof VOCABULARY;
