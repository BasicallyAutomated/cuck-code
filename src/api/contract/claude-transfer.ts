/**
 * Transfer from Claude Code (DESIGN.md § Legacy project import, "Claude Code, outside the repo"; the recipe
 * docs/recipes/transfer-from-claude-code.md): a Claude Code project picked up mid-flight. The person's machine
 * EXPORTS a bundle (a zip, format v1 below) from Claude Code's own state, and the engine IMPORTS it into a project with
 * no AI: memory files become memory notes, CLAUDE.md files rules, plans knowledge documents and the project's plan,
 * their checkbox lines the progress ledger, workflow runs handoff records, transcripts read-only history. "Continue
 * from Claude Code" then starts a session whose opening context holds all of it.
 *
 * Where the export reads (shape only; Claude Code's layout, re-checked at build time because it moves):
 *
 *   ~/.claude/projects/<slug>/                      <slug> = the project's absolute path, every non-alphanumeric as `-`
 *     memory/*.md, memory/MEMORY.md                 notes with frontmatter (name, description, metadata.type); the index
 *     <session>.jsonl                               a session's transcript, one JSON event per line
 *     <session>/subagents/workflows/<run>/          journal.jsonl ({type:"started"|"result", agentId, …}), agent-*.jsonl
 *     <session>/workflows/scripts/*.js              the run's script (`export const meta`): read as text, never run
 *   ~/.claude/plans/*.md                            plans, found by their paths in memory, MEMORY.md and transcripts
 *                                                   (any spelling of the folder resolves by basename to <claude dir>/plans/)
 *   CLAUDE.md at any depth in the repo, and ~/.claude/CLAUDE.md (only when the person opts in)
 *
 * The bundle (every path below is relative to the zip's root, forward slashes, no `..`, never absolute):
 *
 *   manifest.json            ClaudeTransferManifest
 *   memory/<file>.md         each memory file byte for byte (after redaction), MEMORY.md included
 *   instructions/project/<repo path>   each CLAUDE.md, at its repo-relative path
 *   instructions/user/CLAUDE.md        the user-level file, only with `userInstructions`
 *   plans/<name>.md          each referenced plan
 *   ledger.json              ClaudeLedger, parsed from the plans and the repo's LEDGER.md
 *   workflows/<run>/run.json ClaudeWorkflowRun;  workflows/<run>/script.js  the script as text
 *   transcripts/<session>.json  ClaudeTranscript (the last turns of the newest sessions; text and tool names only)
 *   redactions.json          ClaudeTransferRedaction[]: what the secret scan removed, by place only
 *   instructions/inherited/<depth>/<CLAUDE.md|AGENTS.md>  an ancestor folder's instruction file (D13), `depth` levels
 *                            above the repo root; listed in `inheritedInstructions` with where it came from
 *   git/repo.bundle          the repo as a git bundle (D14), when `git.bundle` names it: every local branch and tag
 *                            (`history: kept`) or HEAD's tree as one new commit (`head_only`), plus the
 *                            CLAUDE_TRANSFER_UNCOMMITTED_BRANCH commit when uncommitted work is carried
 *
 * Choosing what goes (D11): `--exclude <glob>` (repeatable) matches an item's `id` (a memory file's name, a plan's
 * name, a transcript's session id, a workflow run's id); `--no-plans` / `--no-ledger` turn their part off; the summary
 * lists every item with its `claudeTransferShortId`, and what was left out is in `excluded`. A repo inside a folder
 * with its own Claude Code folder (D12: any ancestor below the home folder) gets that folder's matching chats, notes
 * and runs offered as a `parent` source, packed only when picked (`--parent`, or by id); it works when the repo has no
 * Claude Code folder of its own.
 *
 * The API (endpoints a builder adds with `pnpm new:endpoint`; the names are part of this contract):
 *
 *   importClaudeTransfer    POST /v1/code/projects/{projectId}/claude-transfers         ImportClaudeTransferRequest → ClaudeTransfer
 *   getClaudeTransfer       GET  /v1/code/projects/{projectId}/claude-transfers/{id}    → ClaudeTransfer
 *   listClaudeHandoffs      GET  /v1/code/projects/{projectId}/claude-transfers/{id}/handoffs  → { handoffs: ClaudeHandoff[] }
 *   listClaudeHistory       GET  /v1/code/projects/{projectId}/claude-transfers/{id}/history   → { transcripts: ClaudeTranscript[] }
 *   continueFromClaude      POST /v1/code/projects/{projectId}/claude-transfers/{id}/continue  → ContinueFromClaudeResult
 *   listClaudeTransfers     GET  /v1/code/projects/{projectId}/claude-transfers         → { transfers: ClaudeTransfer[] }
 *                           (added by the engine's builder: a project finds its transfer without knowing its id)
 *
 * Pure data, pure helpers and the endpoint table only: no I/O, no clock. The zod schemas:
 * src/api/worker/http/claude-transfer.ts.
 */
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export const CLAUDE_TRANSFER_FORMAT = 'cuck-claude-transfer';
export const CLAUDE_TRANSFER_VERSION = 1;

/** The parts a bundle may hold. `userInstructions` is off unless the person opts in, at export and at import. */
export const CLAUDE_TRANSFER_PARTS = [
  'memory',
  'instructions',
  'userInstructions',
  'plans',
  'ledger',
  'workflows',
  'transcripts',
] as const;
export type ClaudeTransferPart = (typeof CLAUDE_TRANSFER_PARTS)[number];

export const CLAUDE_TRANSFER_PATHS = {
  manifest: 'manifest.json',
  redactions: 'redactions.json',
  ledger: 'ledger.json',
  memoryDir: 'memory',
  memoryIndex: 'memory/MEMORY.md',
  instructionsDir: 'instructions/project',
  userInstructions: 'instructions/user/CLAUDE.md',
  plansDir: 'plans',
  workflowsDir: 'workflows',
  transcriptsDir: 'transcripts',
  inheritedDir: 'instructions/inherited',
  gitBundle: 'git/repo.bundle',
} as const;

/** Sizes and counts the export keeps to. The person may raise each up to CLAUDE_TRANSFER_MAX_BOUNDS. */
export interface ClaudeTransferBounds {
  readonly maxMemoryFiles: number;
  /** Any one memory, instruction or script file; a larger one is cut and listed in `truncated`. */
  readonly maxFileBytes: number;
  readonly maxPlans: number;
  readonly maxPlanBytes: number;
  /** The newest runs kept, across sessions. */
  readonly maxWorkflowRuns: number;
  /** An agent's result text (N KB). */
  readonly maxResultBytes: number;
  /** The newest K sessions' transcripts. */
  readonly transcriptSessions: number;
  /** The last M turns of each. */
  readonly turnsPerSession: number;
  /** One turn's text. */
  readonly maxTurnBytes: number;
  readonly maxBundleBytes: number;
}

export const CLAUDE_TRANSFER_DEFAULT_BOUNDS: ClaudeTransferBounds = {
  maxMemoryFiles: 1_000,
  maxFileBytes: 256 * 1024,
  maxPlans: 50,
  maxPlanBytes: 1024 * 1024,
  maxWorkflowRuns: 20,
  maxResultBytes: 16 * 1024,
  transcriptSessions: 3,
  turnsPerSession: 200,
  maxTurnBytes: 8 * 1024,
  maxBundleBytes: 64 * 1024 * 1024,
};

export const CLAUDE_TRANSFER_MAX_BOUNDS: ClaudeTransferBounds = {
  maxMemoryFiles: 10_000,
  maxFileBytes: 4 * 1024 * 1024,
  maxPlans: 500,
  maxPlanBytes: 8 * 1024 * 1024,
  maxWorkflowRuns: 500,
  maxResultBytes: 256 * 1024,
  transcriptSessions: 50,
  turnsPerSession: 5_000,
  maxTurnBytes: 64 * 1024,
  maxBundleBytes: 1024 * 1024 * 1024,
};

export interface ClaudeTransferSource {
  /** The project's absolute path on the exporting machine (shown, never opened by the importer). */
  readonly projectPath: string;
  /** Claude Code's folder name for it (`claudeProjectSlug(projectPath)`). */
  readonly slug: string;
  /** How the Claude Code folder is shown: `~/.claude`, or the path given with `--claude-dir`. */
  readonly claudeDir: string;
}

export interface ClaudeTransferCounts {
  readonly memoryFiles: number;
  readonly instructionFiles: number;
  readonly plans: number;
  readonly ledger: { readonly done: number; readonly inProgress: number; readonly open: number };
  readonly workflowRuns: number;
  readonly agents: number;
  readonly transcripts: number;
  readonly turns: number;
}

export interface ClaudeTransferSecretScan {
  readonly filesScanned: number;
  readonly redactions: number;
  /** Rule → how many values it removed (`github-token: 2`). */
  readonly byRule: Readonly<Record<string, number>>;
}

export interface ClaudeTransferFile {
  readonly path: string;
  readonly bytes: number;
  /** Hex SHA-256 of the bytes in the zip: the importer refuses a bundle whose file does not match. */
  readonly sha256: string;
}

export type ClaudeTransferCut = 'file_too_large' | 'over_count' | 'turns_cut' | 'result_cut' | 'turn_cut';

/** Something the bounds left out or shortened, so the import report can say so. */
export interface ClaudeTransferTruncation {
  readonly path: string;
  readonly reason: ClaudeTransferCut;
  readonly kept: number;
  readonly total: number;
}

/** A plan the export found, and where its path was named. */
export interface ClaudeTransferPlanRef {
  /** `plans/<name>.md` in the bundle. */
  readonly path: string;
  /** As it was named (`~/.claude/plans/<name>.md`). */
  readonly original: string;
  /** Bundle paths (memory files, transcripts) or `LEDGER.md` that named it. */
  readonly referencedFrom: readonly string[];
  /** Set when the plan file was gone and the text was replayed from a chat's tool calls (`rebuilt from transcript`). */
  readonly rebuilt?: ClaudeTransferPlanRebuilt;
}

/** What a rebuild from a transcript did: the Write it started from (1, or 0 when it started from ExitPlanMode text), edits applied, edits skipped (old text not found). */
export interface ClaudeTransferPlanRebuilt {
  readonly writes: number;
  readonly editsApplied: number;
  readonly editsSkipped: number;
}

/**
 * A Claude Code project folder besides the repo's own key (2026-11-21: a monorepo is ONE project with areas).
 * Claude Code keeps one folder per working directory, so a run started in a subfolder (`plugins/tabletop`) or in a
 * worktree (`git worktree list`, `.claude/worktrees/*`) has its own. The export lists every one it finds with its
 * counts (`included` false until the person picks it); an included subfolder's transcripts and memory are tagged with
 * that folder (`area`), a worktree's join the main project.
 */
export type ClaudeTransferSourceKind = 'main' | 'subfolder' | 'worktree' | 'parent';

/**
 * Why a parent folder's item was matched to the repo (D12): a transcript whose working folder is inside the repo, or
 * whose tool calls name paths inside it at least CLAUDE_PARENT_TOOL_PATH_THRESHOLD times; a note that names the repo's
 * path or its folder's name; a workflow run whose agents worked in the repo.
 */
export type ClaudeParentMatchReason =
  'cwd_inside' | 'tool_paths' | 'names_repo_path' | 'names_repo_folder' | 'agents_worked_in';

/** Tool calls naming paths inside the repo that make a parent folder's transcript count as the repo's (D12). */
export const CLAUDE_PARENT_TOOL_PATH_THRESHOLD = 3;

export interface ClaudeTransferSourceRef {
  readonly slug: string;
  readonly kind: ClaudeTransferSourceKind;
  /** The working folder it belongs to on the exporting machine (shown, never opened by the importer). */
  readonly path: string;
  /** For a subfolder: its repo-relative path (`plugins/tabletop`); null for the main key and a worktree. */
  readonly area: string | null;
  readonly transcripts: number;
  readonly memoryFiles: number;
  /** Packed into this bundle. */
  readonly included: boolean;
  /**
   * A `parent` source (D12; `path` is the ancestor folder, `transcripts` and `memoryFiles` count only the items matched
   * to the repo): its matched workflow runs and why items matched. Absent for the other kinds.
   */
  readonly parent?: {
    readonly workflowRuns: number;
    readonly matchedBy: readonly ClaudeParentMatchReason[];
  };
}

/** Where an included sibling folder's memory files sit in the bundle: `memory/sources/<slug>/<file>.md`. */
export const claudeSourceMemoryDir = (slug: string): string => `${CLAUDE_TRANSFER_PATHS.memoryDir}/sources/${slug}`;

export interface ClaudeTransferManifest {
  readonly format: typeof CLAUDE_TRANSFER_FORMAT;
  readonly version: typeof CLAUDE_TRANSFER_VERSION;
  readonly exportedAt: IsoTimestamp;
  /** The app and version that wrote it (`cuck 0.9.0`). */
  readonly exporter: string;
  readonly source: ClaudeTransferSource;
  readonly parts: Readonly<Record<ClaudeTransferPart, boolean>>;
  readonly counts: ClaudeTransferCounts;
  readonly bounds: ClaudeTransferBounds;
  readonly secretScan: ClaudeTransferSecretScan;
  readonly plans: readonly ClaudeTransferPlanRef[];
  /** Every file of the bundle but the manifest itself, sorted by path. */
  readonly files: readonly ClaudeTransferFile[];
  readonly truncated: readonly ClaudeTransferTruncation[];
  /**
   * Every Claude Code folder the export found for the repo, the main key first (with `included` false and zero counts
   * when the repo has no folder of its own but a `parent` source matched). Absent in older bundles.
   */
  readonly sources?: readonly ClaudeTransferSourceRef[];
  /** What the person chose (D11–D14). Absent in older bundles (their defaults: no parent, no git). */
  readonly choices?: ClaudeTransferChoices;
  /** Items the export found and left out, and why (D11). Absent in older bundles. */
  readonly excluded?: readonly ClaudeTransferExclusion[];
  /** Notes that name another known repository's path: they may belong to another project (D11). */
  readonly foreign?: readonly ClaudeTransferForeignHint[];
  /** Ancestor folders' instruction files carried (D13), nearest first. */
  readonly inheritedInstructions?: readonly ClaudeInheritedInstruction[];
  /** The repo's git state as carried (D14); absent when the repo is not a git work tree or in older bundles. */
  readonly git?: ClaudeTransferGit;
}

// ── choosing what goes, parent folders, inherited instructions, git (D11–D14) ──────────────────────────────────────

/** What one item of a bundle is: what `--exclude` and the pick step name it by. */
export const CLAUDE_TRANSFER_ITEM_KINDS = [
  'memory',
  'plan',
  'transcript',
  'workflow_run',
  'ledger',
  'inherited_instructions',
] as const;
export type ClaudeTransferItemKind = (typeof CLAUDE_TRANSFER_ITEM_KINDS)[number];

/**
 * An item's handle in the summary and the pick step: a memory file's or plan's name without `.md`, the first 8
 * characters of a session or run id, `ledger`, or `inherited-<depth>`. `--exclude` matches the full `id` or this.
 */
export function claudeTransferShortId(kind: ClaudeTransferItemKind, id: string): string {
  if (kind === 'memory' || kind === 'plan') return id.replace(/\.md$/, '');
  if (kind === 'transcript' || kind === 'workflow_run') return id.slice(0, 8);
  return id;
}

/** Why an item is not in the bundle: an `--exclude` pattern, unpicked in the pick step, its part off, a parent source not picked, or (a plan) a file the chats name that is no longer there. */
export type ClaudeTransferExclusionReason = 'pattern' | 'picked' | 'part_off' | 'parent_not_picked' | 'missing';

export interface ClaudeTransferExclusion {
  readonly kind: ClaudeTransferItemKind;
  /** The item's full id (a file name, a session or run id, `ledger`, `inherited-<depth>`). */
  readonly id: string;
  readonly reason: ClaudeTransferExclusionReason;
  /** The `--exclude` pattern that matched (reason `pattern`); null otherwise. */
  readonly pattern: string | null;
  /** The Claude Code folder it was in (a sibling's or parent's slug); null for the repo's own. */
  readonly sourceSlug: string | null;
}

/** A note that names another known repository (a linked project's folder, a git work tree found nearby). */
export interface ClaudeTransferForeignHint {
  /** The note's bundle path (`memory/…`), or its name when it was excluded. */
  readonly path: string;
  /** The other repository's path as the note names it. */
  readonly otherRepo: string;
}

/** Instruction file names carried from ancestor folders (D13). The person's own `~/.claude/CLAUDE.md` is never one. */
export const CLAUDE_INHERITED_FILES = ['CLAUDE.md', 'AGENTS.md'] as const;
export type ClaudeInheritedFile = (typeof CLAUDE_INHERITED_FILES)[number];

/** Where an ancestor's file sits in the bundle: `instructions/inherited/<depth>/<file>` (1 = the repo's parent folder). */
export const claudeInheritedInstructionPath = (depth: number, file: ClaudeInheritedFile): string =>
  `${CLAUDE_TRANSFER_PATHS.inheritedDir}/${String(depth)}/${file}`;

/**
 * An ancestor folder's instruction file, carried as an "inherited instructions" rules file marked with where it came
 * from (Claude Code applied it: ON by default, `--no-parent-instructions` skips them all).
 */
export interface ClaudeInheritedInstruction {
  /** `claudeInheritedInstructionPath(depth, file)`. */
  readonly path: string;
  /** The file on the exporting machine (shown, never opened by the importer). */
  readonly original: string;
  /** Levels above the repo root (1 = its parent). */
  readonly depth: number;
  readonly file: ClaudeInheritedFile;
  /** Its size as carried (it is never cut in the bundle). */
  readonly bytes: number;
  /** Over the session's cap: the importer gives it the section index (D15) instead of a cut start. */
  readonly oversized: boolean;
}

/** The branch uncommitted work is carried on (D14): one commit on top of HEAD; the repo's own branch stays HEAD. */
export const CLAUDE_TRANSFER_UNCOMMITTED_BRANCH = 'claude-transfer/uncommitted';

/**
 * Why history was not carried (`head_only`): the secret scan over the history found something (the summary names
 * commit and path, never the value; `--keep-history` carries it anyway), it was over the bundle's bound, or git could
 * not make the bundle (a shallow clone, a broken object).
 */
export type ClaudeTransferHistoryReason = 'secret_found' | 'too_large' | 'unavailable';

/** One secret-scan hit in the history: where, by which rule. Never the value. */
export interface ClaudeTransferHistoryFinding {
  readonly commit: string;
  readonly path: string;
  readonly rule: string;
}

export interface ClaudeTransferGit {
  /** The bundle file in the zip (`CLAUDE_TRANSFER_PATHS.gitBundle`), or null when the repo travels by the folder import. */
  readonly bundle: string | null;
  /** HEAD: its branch (null when detached) and commit. */
  readonly head: { readonly branch: string | null; readonly commit: string };
  readonly history: {
    readonly mode: 'kept' | 'head_only';
    /** Null when kept. */
    readonly reason: ClaudeTransferHistoryReason | null;
    /** Carried (kept), or found (head_only). */
    readonly branches: number;
    readonly tags: number;
    readonly commits: number;
    /** The scan's hits (also when `--keep-history` carried them). */
    readonly findings: readonly ClaudeTransferHistoryFinding[];
  };
  /**
   * Uncommitted work carried as one commit on CLAUDE_TRANSFER_UNCOMMITTED_BRANCH (modified, deleted and untracked
   * files, not ignored; paths with spaces as they are); null when there was none or `--no-uncommitted`.
   */
  readonly uncommitted: {
    readonly branch: typeof CLAUDE_TRANSFER_UNCOMMITTED_BRANCH;
    readonly commit: string;
    readonly modified: number;
    readonly deleted: number;
    readonly untracked: number;
    /** Lines changed against HEAD (added + removed), for the summary. */
    readonly lines: number;
  } | null;
  /**
   * The repository this one is nested in (its own git repo inside another project's checkout, in a folder that one
   * ignores): the transfer resolves to the nested repo's OWN project, never the outer one's. Null when not nested.
   */
  readonly nestedIn: string | null;
}

/** What the person chose at export (D11–D14). */
export interface ClaudeTransferChoices {
  /** Ancestor instruction files carried (default true). */
  readonly parentInstructions: boolean;
  /** Uncommitted work carried on its branch (default true). */
  readonly uncommitted: boolean;
  /** History carried although the scan found something (`--keep-history`; default false). */
  readonly keepHistory: boolean;
  /** Parent sources: none picked (default), all (`--parent`), or some by id. */
  readonly parent: 'none' | 'all' | 'picked';
  /** The `--exclude` patterns, as given. */
  readonly exclude: readonly string[];
}

/** One value the secret scan removed: where, by which rule, under which name. Never the value. */
export interface ClaudeTransferRedaction {
  readonly path: string;
  /** 1-based in the bundle file; null for a JSON file's field (`field` says which). */
  readonly line: number | null;
  readonly field: string | null;
  readonly rule: string;
  readonly name: string;
}

// ── memory ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const CLAUDE_MEMORY_TYPES = ['user', 'feedback', 'project', 'reference'] as const;
export type ClaudeMemoryType = (typeof CLAUDE_MEMORY_TYPES)[number];

/** A memory file's frontmatter as read (no field is required: a file without one is a `project` fact). */
export interface ClaudeMemoryFrontmatter {
  readonly name: string | null;
  readonly description: string | null;
  readonly type: ClaudeMemoryType | null;
}

/**
 * How a Claude Code memory type becomes a memory note (@cuckcode/memory's kinds and anchors, spelled here so the
 * contract imports no package). `user` is about the person and follows them; the rest belong to the project.
 */
export const CLAUDE_MEMORY_MAPPING: Readonly<
  Record<
    ClaudeMemoryType,
    { readonly kind: 'fact' | 'preference' | 'procedure'; readonly anchor: 'person' | 'project' }
  >
> = {
  user: { kind: 'preference', anchor: 'person' },
  feedback: { kind: 'procedure', anchor: 'project' },
  project: { kind: 'fact', anchor: 'project' },
  reference: { kind: 'fact', anchor: 'project' },
};

// ── ledger ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ClaudeLedgerStatus = 'done' | 'in_progress' | 'open';

export interface ClaudeLedgerLine {
  /** `A2d.4` when the line names one (bold or leading), else null. */
  readonly id: string | null;
  /** The line's text after the checkbox and the id. */
  readonly text: string;
  readonly status: ClaudeLedgerStatus;
  /** The nearest heading's key (`A2d` for `#### A2d: Legacy import`), or null. */
  readonly phase: string | null;
  /** `plans/<name>.md` or `LEDGER.md` (the repo's), and the 1-based line. */
  readonly source: { readonly path: string; readonly line: number };
  /** The indented lines after it, as written (where `partial …` / `in progress` markers live). */
  readonly detail: readonly string[];
}

export interface ClaudeLedger {
  readonly sources: readonly string[];
  readonly lines: readonly ClaudeLedgerLine[];
  readonly counts: ClaudeTransferCounts['ledger'];
}

// ── workflows ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** `live`: started and had no result when exported (it is NOT running after the transfer). */
export type ClaudeWorkflowAgentState = 'done' | 'live' | 'never_started';
export type ClaudeWorkflowRunState = 'finished' | 'was_running' | 'unknown';

export interface ClaudeWorkflowAgent {
  readonly agentId: string | null;
  readonly label: string;
  readonly state: ClaudeWorkflowAgentState;
  readonly startedAt: IsoTimestamp | null;
  readonly finishedAt: IsoTimestamp | null;
  /** The result text, cut at the bound (`resultTruncated`); null unless `done`. */
  readonly result: string | null;
  readonly resultBytes: number;
  readonly resultTruncated: boolean;
}

export interface ClaudeWorkflowRun {
  readonly runId: string;
  readonly sessionId: string;
  /** From the script's `export const meta` (read as text), else null. */
  readonly name: string | null;
  readonly description: string | null;
  /** `workflows/<run>/script.js`, or null when the script was not found. */
  readonly script: string | null;
  readonly state: ClaudeWorkflowRunState;
  readonly agents: readonly ClaudeWorkflowAgent[];
  /** The Claude Code folder it came from when not the main key (a `parent` source's run, D12). */
  readonly source?: {
    readonly slug: string;
    readonly kind: ClaudeTransferSourceKind;
    readonly area: string | null;
  };
}

// ── transcripts ───────────────────────────────────────────────────────────────────────────────────────────────────

export interface ClaudeTranscriptTurn {
  /** 0-based among the session's turns (kept ones are the last; `keptFrom` is the first kept). */
  readonly index: number;
  readonly role: 'user' | 'assistant';
  readonly at: IsoTimestamp | null;
  readonly text: string;
  readonly textTruncated: boolean;
  /** The tools the turn called, by name, in order (no inputs, no results, no images). */
  readonly tools: readonly string[];
}

export interface ClaudeTranscript {
  readonly sessionId: string;
  readonly startedAt: IsoTimestamp | null;
  readonly lastAt: IsoTimestamp | null;
  readonly totalTurns: number;
  readonly keptFrom: number;
  readonly turns: readonly ClaudeTranscriptTurn[];
  /**
   * The Claude Code folder it came from, when not the main key: a subfolder's area (repo-relative), or a worktree
   * (area null, the main project). The importer may widen `area` to the detected area holding that folder.
   */
  readonly source?: {
    readonly slug: string;
    readonly kind: ClaudeTransferSourceKind;
    readonly area: string | null;
  };
}

// ── the import (the engine's side) ────────────────────────────────────────────────────────────────────────────────

export interface ImportClaudeTransferRequest {
  /** A finished upload holding the bundle zip. */
  readonly uploadId: Id;
  /** Default: every part the bundle holds, except `userInstructions`. */
  readonly parts?: readonly ClaudeTransferPart[];
  /** Index the project's docs and source into its knowledge base by passages (embedded only when an embedder is configured). Default true. */
  readonly indexKnowledge?: boolean;
  /** Run the import's AI analysis afterwards (it costs tokens). Default false: nothing calls a model. */
  readonly analysis?: boolean;
}

export type ClaudeTransferStatus = 'queued' | 'applying' | 'done' | 'partial' | 'failed';

export type ClaudeTransferErrorCode =
  'not_a_bundle' | 'unsupported_version' | 'checksum_mismatch' | 'unsafe_path' | 'too_large' | 'project_unavailable';

/** What the import wrote, part by part (a re-import of the same bundle counts everything `unchanged`). */
export interface ClaudeTransferApplied {
  readonly memoryNotes: {
    readonly created: number;
    readonly unchanged: number;
    readonly review: number;
    readonly refused: number;
  };
  /** Full memory files kept as knowledge documents (a note holds at most a short paragraph). */
  readonly memoryDocuments: number;
  /** `alreadyRead`: a file the session reads from the repo anyway (the root CLAUDE.md, `.claude/rules`). */
  readonly rules: { readonly written: number; readonly alreadyRead: number };
  readonly userRule: 'written' | 'already_read' | 'skipped';
  readonly planDocuments: number;
  /** The project document `plan` got a new version. */
  readonly projectPlan: boolean;
  /** The progress board's ledger file written (`<data folder>/plans/claude-<name>.ledger.md`), or null. */
  readonly ledgerFile: string | null;
  readonly ledger: ClaudeTransferCounts['ledger'];
  readonly handoffs: number;
  readonly transcripts: { readonly sessions: number; readonly turns: number };
  /**
   * The project index at the transfer: the files and chunks it held then (0 on a first transfer: its run is queued),
   * and whether a run was queued to index every file in the background (absent on transfers made before the index).
   */
  readonly knowledge: {
    readonly documents: number;
    readonly passages: number;
    readonly embedded: boolean;
    readonly indexing?: boolean;
  } | null;
  /**
   * The project's areas after the import (src/api/contract/areas.ts): what `detectAreas` suggested from the repo's
   * workspace and manifests (fixtures as `ignored`), merged with any the project already had. A person confirms them;
   * nothing is scoped by a suggestion. Absent on transfers made before areas.
   */
  readonly areas?: readonly ClaudeTransferAreaView[];
  /**
   * How memory notes were placed: `scoped` got an area (their text names its folder, package or a path in it, or they
   * came from that subfolder's Claude Code folder), `machine` went to a machine they name, `flagged` name a host but no
   * known machine and wait in review as project notes, `duplicates` were the same note from another folder.
   */
  readonly memoryPlacement?: {
    readonly scoped: number;
    readonly machine: number;
    readonly flagged: number;
    readonly duplicates: number;
  };
  /** Other tools' notes the repo holds (`.serena/memories/**`): notes made, and long ones kept as documents too. */
  readonly toolMemory?: { readonly notes: number; readonly documents: number };
  /** Other tools' rules the repo holds (`.cursor/rules/**`, …) written as rules files. */
  readonly toolRules?: number;
}

/** One area as the transfer reports it. */
export interface ClaudeTransferAreaView {
  readonly path: string;
  readonly name: string;
  readonly kind: 'app' | 'package' | 'plugin' | 'service' | 'other';
  readonly status: 'suggested' | 'confirmed' | 'ignored';
}

export interface ClaudeTransfer {
  readonly id: Id;
  readonly projectId: Id;
  readonly status: ClaudeTransferStatus;
  readonly source: ClaudeTransferSource;
  readonly exportedAt: IsoTimestamp;
  readonly parts: Readonly<Record<ClaudeTransferPart, boolean>>;
  readonly counts: ClaudeTransferCounts;
  readonly secretScan: ClaudeTransferSecretScan;
  readonly truncated: readonly ClaudeTransferTruncation[];
  readonly applied: ClaudeTransferApplied | null;
  readonly warnings: readonly string[];
  readonly error: { readonly code: ClaudeTransferErrorCode; readonly message: string } | null;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

/** One workflow run as the continuing session and the project see it. */
export interface ClaudeHandoff {
  readonly id: Id;
  readonly transferId: Id;
  readonly runId: string;
  readonly sessionId: string;
  readonly name: string | null;
  readonly state: ClaudeWorkflowRunState;
  readonly finished: readonly {
    readonly agentId: string | null;
    readonly label: string;
    readonly result: string | null;
  }[];
  /** Running in Claude Code when exported; not running here. */
  readonly wasRunning: readonly { readonly agentId: string | null; readonly label: string }[];
  readonly neverStarted: readonly { readonly label: string }[];
}

export interface ContinueFromClaudeResult {
  readonly sessionId: Id;
  /** Pre-filled in the composer; nothing is sent (no model call) until the person sends it. */
  readonly draftMessage: string;
  /** The opening context's sections, by label, with their rough size. */
  readonly sections: readonly { readonly label: string; readonly tokens: number }[];
}

/** The opening context of "Continue from Claude Code", in order, and its budgets (characters). */
export const CLAUDE_CONTINUE_CONTEXT = {
  order: ['handoff', 'ledger', 'plan', 'memory', 'rules', 'transcript'] as const,
  /** Past this the plan goes in as `planOutline` (headings, ledger lines, each section's first paragraph). */
  maxPlanChars: 24_000,
  maxMemoryNotes: 40,
  transcriptTailTurns: 20,
} as const;

// ── pure helpers both sides use ───────────────────────────────────────────────────────────────────────────────────

/**
 * Claude Code's folder name for a project: the absolute path with every character that is not a letter or a digit as
 * `-` (so `/` and `\`, and also `.`: `/x/repo/.claude/worktrees/a` → `-x-repo--claude-worktrees-a`, as the real
 * folders are named). Older folders replaced only the separators: `claudeProjectSlugLegacy`, which the export also tries.
 */
export const claudeProjectSlug = (absolutePath: string): string => absolutePath.replace(/[^A-Za-z0-9]/g, '-');

/** The separators-only spelling of `claudeProjectSlug` (equal for paths with no `.`, `_` or other punctuation). */
export const claudeProjectSlugLegacy = (absolutePath: string): string => absolutePath.replace(/[\\/]/g, '-');

/** A bundle path is relative, forward-slashed and stays inside the zip. */
export function isSafeBundlePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.includes('\\') || /^[A-Za-z]:/.test(path)) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** Plan paths named in a text: `~/.claude/plans/x.md`, `$HOME/…`, `/home/<u>/.claude/plans/x.md` (or `claudeDir`'s). */
export function findPlanReferences(text: string, claudeDir?: string): readonly string[] {
  const found = new Set<string>();
  const roots = ['~/\\.claude', '\\$HOME/\\.claude', '/(?:home|Users)/[^/\\s`"\')]+/\\.claude'];
  if (claudeDir !== undefined) roots.push(claudeDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(?:${roots.join('|')})/plans/[A-Za-z0-9._-]+\\.md`, 'g');
  for (const match of text.matchAll(pattern)) found.add(match[0]);
  return [...found].sort();
}

const STRING = /^\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(.*?))\s*$/;
const unquote = (raw: string): string => {
  const match = STRING.exec(raw);
  return (match?.[1] ?? match?.[2] ?? match?.[3] ?? '').trim();
};

/**
 * A memory file's frontmatter (`---` block at the top): `name`, `description`, and `type` either at the top level or
 * under `metadata:`. Anything else is ignored; an unknown type reads as null.
 */
export function parseClaudeMemoryFrontmatter(text: string): {
  readonly frontmatter: ClaudeMemoryFrontmatter;
  readonly body: string;
} {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { frontmatter: { name: null, description: null, type: null }, body: text };
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (end < 0) return { frontmatter: { name: null, description: null, type: null }, body: text };
  const fields = new Map<string, string>();
  for (const line of lines.slice(1, end)) {
    const field = /^\s*([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (field?.[1] !== undefined && field[2] !== undefined && field[2].trim() !== '')
      fields.set(field[1], unquote(field[2]));
  }
  const type = fields.get('type') ?? null;
  return {
    frontmatter: {
      name: fields.get('name') ?? null,
      description: fields.get('description') ?? null,
      type: CLAUDE_MEMORY_TYPES.find((known) => known === type) ?? null,
    },
    body: lines
      .slice(end + 1)
      .join('\n')
      .replace(/^\n+/, ''),
  };
}

const CHECKBOX = /^- \[( |x|X|~|-)\]\s+(.*)$/;
const BOLD_ID = /^\*\*([^*]+)\*\*\s*(.*)$/;
const LEADING_ID = /^([A-Za-z]{1,4}\d*[a-z]?\.\d+[a-z]?)\b[:\s]\s*(.*)$/;
const HEADING = /^#{1,6}\s+(.*?)\s*$/;
/** A marker saying a line is under way: `partial 2026-…`, `in progress`, `WIP`, `ongoing`. */
export const CLAUDE_LEDGER_IN_PROGRESS = /(^|[\s(*_-])(partial|in[ -]progress|wip|ongoing)\b/i;

/**
 * The checkbox lines of a plan or ledger: `- [x]` done; `- [ ]` open, or in progress when it or its indented detail
 * carries an CLAUDE_LEDGER_IN_PROGRESS; `- [~]` / `- [-]` in progress. Ids are kept (`**A2d.4**` or a leading `A2d.4`).
 */
export function parseClaudeLedger(text: string, path: string): readonly ClaudeLedgerLine[] {
  const rows = text.split(/\r?\n/);
  const out: ClaudeLedgerLine[] = [];
  let phase: string | null = null;
  let open: { start: number; mark: string; rest: string; phase: string | null } | null = null;
  const close = (endExclusive: number): void => {
    if (open === null) return;
    const detail = rows.slice(open.start + 1, endExclusive).filter((row) => row.trim() !== '');
    const bold = BOLD_ID.exec(open.rest);
    const lead = bold === null ? LEADING_ID.exec(open.rest) : null;
    const id = (bold?.[1] ?? lead?.[1] ?? null)?.trim() ?? null;
    const body = (bold?.[2] ?? lead?.[2] ?? open.rest).trim();
    const marked =
      CLAUDE_LEDGER_IN_PROGRESS.test(open.rest) || detail.some((row) => CLAUDE_LEDGER_IN_PROGRESS.test(row));
    const status: ClaudeLedgerStatus =
      open.mark === 'x' || open.mark === 'X'
        ? 'done'
        : open.mark === '~' || open.mark === '-' || marked
          ? 'in_progress'
          : 'open';
    out.push({ id, text: body, status, phase: open.phase, source: { path, line: open.start + 1 }, detail });
    open = null;
  };
  rows.forEach((row, index) => {
    const heading = HEADING.exec(row);
    if (heading !== null) {
      close(index);
      const name = heading[1] ?? '';
      phase = /^([A-Za-z][A-Za-z0-9]*)\s*:/.exec(name)?.[1] ?? name;
      return;
    }
    const box = CHECKBOX.exec(row);
    if (box !== null) {
      close(index);
      open = { start: index, mark: box[1] ?? ' ', rest: box[2] ?? '', phase };
      return;
    }
    if (open !== null && !/^\s/.test(row) && row.trim() !== '') close(index);
  });
  close(rows.length);
  return out;
}

export function claudeLedgerCounts(lines: readonly ClaudeLedgerLine[]): ClaudeTransferCounts['ledger'] {
  const of = (status: ClaudeLedgerStatus) => lines.filter((line) => line.status === status).length;
  return { done: of('done'), inProgress: of('in_progress'), open: of('open') };
}

// ── the endpoints ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface ClaudeTransferList {
  /** The project's transfers, newest first (one per Claude Code folder: a second transfer updates its row). */
  readonly transfers: readonly ClaudeTransfer[];
}

export interface ClaudeHandoffList {
  readonly handoffs: readonly ClaudeHandoff[];
}

export interface ClaudeHistory {
  readonly transcripts: readonly ClaudeTranscript[];
}

export const claudeTransferApi = defineApi({
  endpoints: {
    /** Applies a bundle (a finished upload) to the project, with no AI; a refused bundle is a `validation` error. */
    importClaudeTransfer: endpoint
      .post('/v1/code/projects/:projectId/claude-transfers')
      .body<ImportClaudeTransferRequest>()
      .returns<ClaudeTransfer>(),
    listClaudeTransfers: endpoint.get('/v1/code/projects/:projectId/claude-transfers').returns<ClaudeTransferList>(),
    getClaudeTransfer: endpoint
      .get('/v1/code/projects/:projectId/claude-transfers/:transferId')
      .returns<ClaudeTransfer>(),
    listClaudeHandoffs: endpoint
      .get('/v1/code/projects/:projectId/claude-transfers/:transferId/handoffs')
      .returns<ClaudeHandoffList>(),
    listClaudeHistory: endpoint
      .get('/v1/code/projects/:projectId/claude-transfers/:transferId/history')
      .returns<ClaudeHistory>(),
    /** Starts the takeover session; nothing is sent until the person sends the draft. */
    continueFromClaude: endpoint
      .post('/v1/code/projects/:projectId/claude-transfers/:transferId/continue')
      .returns<ContinueFromClaudeResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    importClaudeTransfer: (projectId: Id, body: ImportClaudeTransferRequest, options?: RequestOptions) =>
      request('importClaudeTransfer', { path: { projectId }, body }, options),
    listClaudeTransfers: (projectId: Id, options?: RequestOptions) =>
      request('listClaudeTransfers', { path: { projectId } }, options),
    getClaudeTransfer: (projectId: Id, transferId: Id, options?: RequestOptions) =>
      request('getClaudeTransfer', { path: { projectId, transferId } }, options),
    listClaudeHandoffs: (projectId: Id, transferId: Id, options?: RequestOptions) =>
      request('listClaudeHandoffs', { path: { projectId, transferId } }, options),
    listClaudeHistory: (projectId: Id, transferId: Id, options?: RequestOptions) =>
      request('listClaudeHistory', { path: { projectId, transferId } }, options),
    continueFromClaude: (projectId: Id, transferId: Id, options?: RequestOptions) =>
      request('continueFromClaude', { path: { projectId, transferId } }, options),
    // @gen:client
  }),
});
