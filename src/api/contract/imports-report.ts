/**
 * Legacy project import, the part after intake (DESIGN.md § Legacy project import, pipeline steps 3, 5 and 6; ledger
 * A2d.4, A2d.6, A2d.7, A2d.8): what the secret scan moved into the project's secret store, how the analysis subagents
 * went, and the import report a person accepts, edits or drops section by section. A re-import's report holds only
 * what is new or changed since the import before it.
 */
import type { ClaudeTransferApplied, ClaudeTransferAreaView, ClaudeTransferCounts } from './claude-transfer.ts';
import type { Id, IsoTimestamp } from './common.ts';

/** `stored`: moved into the project's secret store; `exists`: the store already had that name (kept as it was); `invalid`: too short or a name the store refuses (redacted all the same). */
export type CodeImportSecretStatus = 'stored' | 'exists' | 'invalid';

/** One secret the scan found. Never its value: the value went to the store, and the file holds its marker. */
export interface CodeImportSecretFinding {
  /** Its name in the store (the variable it was assigned to, or one made from its kind). */
  readonly name: string;
  /** Where it was: `config/.env:3`, or a path alone for a file that only holds secrets. */
  readonly foundAt: string;
  /** The rule that found it (`github-token`, `env-file`, …). */
  readonly rule: string;
  readonly status: CodeImportSecretStatus;
  /**
   * `removed`: the file only held secrets and left the tree; `redacted`: the value was replaced by `[secret:NAME]`;
   * `kept`: the file is exactly as the project's own history commits it, so it was left as it is (the value is in the
   * store as well).
   */
  readonly action: 'removed' | 'redacted' | 'kept';
}

/** The analysis subagents (§ Legacy project import, step 5). */
export type CodeImportAnalysisRole = 'architect' | 'instructions' | 'memories' | 'build' | 'tasks' | 'converter';

export type CodeImportAnalysisRunStatus = 'queued' | 'running' | 'done' | 'failed' | 'stopped' | 'skipped';

export interface CodeImportAnalysisRun {
  readonly role: CodeImportAnalysisRole;
  readonly status: CodeImportAnalysisRunStatus;
  /** What it spent (US dollars), and the share of the analysis budget it was given. */
  readonly costUsd: number;
  readonly budgetUsd: number;
  readonly steps: number;
  /** Why it failed, stopped or was skipped; null when it finished. */
  readonly note: string | null;
}

/** `off`: no model may read this project yet (none is configured for imports); the report holds what needs no AI. */
export type CodeImportAnalysisStatus = 'waiting' | 'running' | 'done' | 'off';

export interface CodeImportAnalysis {
  readonly status: CodeImportAnalysisStatus;
  readonly budgetUsd: number;
  readonly costUsd: number;
  readonly runs: readonly CodeImportAnalysisRun[];
  /**
   * Why no AI read the project, when `status` is `off` (A2d.3): `blocked`, every vendor the organisation's AI policy
   * allows is blocked for the project (`detail`: the blocks' own words); `no-model`, no model may read imported
   * projects on this server; `no-organisation`, there is no organisation to bill; `not-asked`, the import was asked to
   * run no analysis (`CodeImportProjectRequest.analysis: false`). Absent on an older item.
   */
  readonly off?: CodeImportAnalysisOff;
  /**
   * How many of the project's files `/init`'s plan was given, and whether a cap cut the list (the report says so
   * rather than going quiet). Absent on an older item.
   */
  readonly listed?: { readonly files: number; readonly truncated: boolean };
}

export type CodeImportAnalysisOffCause = 'blocked' | 'no-model' | 'no-organisation' | 'not-asked';

export interface CodeImportAnalysisOff {
  readonly cause: CodeImportAnalysisOffCause;
  readonly detail: string | null;
}

export type CodeImportSectionKey =
  'brief' | 'instructions' | 'memories' | 'done' | 'tasks' | 'secrets' | 'skills' | 'hooks';

export const CODE_IMPORT_SECTION_KEYS: readonly CodeImportSectionKey[] = [
  'brief',
  'instructions',
  'memories',
  'done',
  'tasks',
  'secrets',
  'skills',
  'hooks',
];

export type CodeImportMemoryKind = 'fact' | 'preference' | 'procedure' | 'tool';

export interface CodeImportEntry {
  /** Stable across re-imports: the same material keeps its id, so a re-import can tell new from changed. */
  readonly id: string;
  readonly title: string;
  readonly body: string;
  /** The file (and line) it came from, when it came from one. */
  readonly source: string | null;
  /** On a re-import: `changed` when an entry with this id was proposed before with other content. */
  readonly change: 'new' | 'changed';
  /** A memory's kind and the miner's confidence; `personal`: a preference of the importer's own. */
  readonly memory: {
    readonly kind: CodeImportMemoryKind;
    readonly confidence: number;
    readonly personal: boolean;
  } | null;
}

export type CodeImportDecision = 'pending' | 'accepted' | 'dropped';

export interface CodeImportSection {
  readonly key: CodeImportSectionKey;
  readonly decision: CodeImportDecision;
  readonly entries: readonly CodeImportEntry[];
  /** On a re-import: entries left out because they are the same as last time. */
  readonly unchanged: number;
  /** A line for the person (why a section is empty, what accepting does). Null when there is nothing to say. */
  readonly note: string | null;
}

export interface CodeImportReport {
  readonly importId: Id;
  readonly itemId: Id;
  readonly projectId: Id | null;
  readonly name: string;
  /** The import item this one re-imports, or null for a first import. */
  readonly reimportOf: Id | null;
  /** A re-import's file difference against the project as it was; null on a first import. */
  readonly files: {
    readonly added: readonly string[];
    readonly changed: readonly string[];
    /** In the project, not in the new source: listed, never deleted. */
    readonly missing: readonly string[];
  } | null;
  readonly analysis: CodeImportAnalysis | null;
  readonly sections: readonly CodeImportSection[];
  /** Every section accepted or dropped: the project is live. */
  readonly live: boolean;
  /**
   * "From Claude Code": the project's newest transfer from Claude Code (./claude-transfer.ts), what it held and what
   * it wrote, with no AI. Null when the project has none; absent from an engine without the transfer.
   */
  readonly fromClaude?: CodeImportFromClaude | null;
  /**
   * The project's areas (./areas.ts) as they stand: what the import suggested from the repo's workspace and manifests
   * (test fixtures as `ignored`), for the person to confirm, and any already confirmed. Absent when the project has
   * none or the report has no project yet.
   */
  readonly areas?: readonly ClaudeTransferAreaView[];
}

export interface CodeImportFromClaude {
  readonly transferId: Id;
  readonly exportedAt: IsoTimestamp;
  readonly counts: ClaudeTransferCounts;
  readonly applied: ClaudeTransferApplied | null;
}

export interface DecideCodeImportSectionRequest {
  readonly decision: 'accepted' | 'dropped';
  /** Entries to leave out when accepting (each an entry id of the section). */
  readonly omit?: readonly string[];
  /** Entries accepted with the person's own words. */
  readonly edits?: readonly { readonly id: string; readonly body: string }[];
}
