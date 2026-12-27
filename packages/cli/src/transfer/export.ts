/**
 * The export (src/api/contract/claude-transfer.ts, format v1): finds the repository's Claude Code project folder,
 * collects each part under the bounds, scans every text, and returns the bundle (its files, its manifest and the zip).
 * Read only on the Claude folder and the repository: the only thing written is the zip, by the caller.
 */
import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  CLAUDE_INHERITED_FILES,
  CLAUDE_TRANSFER_FORMAT,
  CLAUDE_TRANSFER_PATHS as P,
  CLAUDE_TRANSFER_VERSION,
  claudeProjectSlug,
  claudeSourceMemoryDir,
  type ClaudeParentMatchReason,
  type ClaudeTransferBounds,
  type ClaudeTransferManifest,
  type ClaudeTransferSourceRef,
} from '../../../../src/api/contract/index.ts';
import { writeZip } from '../../../../server/core/storage/zip-write.ts';
import {
  buildLedger,
  collectInstructions,
  collectMemory,
  collectPlans,
  countMemory,
  readRepoLedger,
} from './collect-files.ts';
import { collectTranscripts, countTranscripts } from './collect-transcripts.ts';
import { collectWorkflows } from './collect-workflows.ts';
import { ItemChooser } from './choose.ts';
import { findClaudeProject, findSiblingFolders, gitWorktrees, slugCandidates, type SiblingFolder } from './discover.ts';
import { BundleDraft } from './draft.ts';
import { foreignHints } from './foreign.ts';
import { prepareGitTransfer, type GitTransfer } from './git-history.ts';
import { collectInherited, inheritedId } from './inherited.ts';
import { ancestorsOf, findParentSources, parentPicked, type ParentSource } from './parent.ts';
import { fileFacts, isFolder } from './read.ts';

export interface ExportOptions {
  /** The repository's absolute path. */
  readonly projectPath: string;
  /** Claude Code's folder (absolute). */
  readonly claudeHome: string;
  /** How that folder is shown in the manifest: `~/.claude`, or the path given. */
  readonly claudeDirShown: string;
  readonly bounds: ClaudeTransferBounds;
  readonly userInstructions: boolean;
  /** Also pack CLAUDE.local.md files (private: only on the person's opt-in). */
  readonly localInstructions?: boolean;
  /**
   * The repo's other Claude Code folders (subfolders, worktrees) to pack besides its own: `all`, or their slugs.
   * Absent: none (they are still found and listed in the manifest, so the person sees what they could add).
   */
  readonly sources?: 'all' | readonly string[];
  /** The repo's linked worktrees (default: `git worktree list`); a seam for the tests. */
  readonly worktrees?: readonly string[];
  /** The person's home folder: ancestors are looked at up to it, never it or above (D12, D13). Null: up to the root. */
  readonly home?: string | null;
  /** `--exclude <glob>` (D11). */
  readonly exclude?: readonly string[];
  /** `--no-plans` / `--no-ledger` (default: both on). */
  readonly plans?: boolean;
  readonly ledger?: boolean;
  /**
   * `--plans-only`: the bundle holds only the plans the newest chats name (and the ledger lines of those plans): no
   * memory, instructions, chats, workflows, parent or sibling folders or git. For refreshing an existing project.
   */
  readonly plansOnly?: boolean;
  /** A parent folder's matching items (D12): none (default), all (`--parent`), or by id. */
  readonly parent?: 'none' | 'all' | readonly string[];
  /** Ancestor CLAUDE.md / AGENTS.md (D13; default on). */
  readonly parentInstructions?: boolean;
  /** The repo's git (D14): read at all (default on), its history although the scan found something, its uncommitted work. */
  readonly git?: boolean;
  readonly keepHistory?: boolean;
  readonly uncommitted?: boolean;
  /** The most the git bundle may weigh (default: the folder import's bound). */
  readonly gitMaxBytes?: number;
  /** `cuck 0.9.0`. */
  readonly exporter: string;
  readonly now: () => Date;
}

export type TransferExportErrorCode = 'no_claude_home' | 'no_claude_project' | 'too_large';

/** An export that cannot be made; `detail` names the place (`message` is never shown: the CLI's copy says it). */
export class TransferExportError extends Error {
  readonly code: TransferExportErrorCode;
  readonly detail: Readonly<Record<string, string | number>>;

  constructor(code: TransferExportErrorCode, detail: Readonly<Record<string, string | number>>) {
    super(`${code}: ${JSON.stringify(detail)}`);
    this.name = 'TransferExportError';
    this.code = code;
    this.detail = detail;
  }
}

export interface ExportedBundle {
  readonly manifest: ClaudeTransferManifest;
  /** Every file of the bundle, the manifest included, as text. */
  readonly files: ReadonlyMap<string, string>;
  readonly zip: Buffer;
  /** The Claude Code project folder that was read (a parent folder's when the repo has none of its own). */
  readonly claudeProjectDir: string;
  /** The repo's other Claude Code folders the export found (included or not: `manifest.sources` says which). */
  readonly siblings: readonly SiblingFolder[];
  /** Ancestor folders' Claude Code folders with the items that worked in the repo (D12), picked or not. */
  readonly parents: readonly ParentSource[];
  /** The repo's git (D14): what the manifest says, and the bundle the folder import carries; null off git. */
  readonly git: GitTransfer | null;
}

/** The folder import's bound on what it carries (./project.ts › FOLDER_IMPORT_MAX_BYTES). */
const GIT_MAX_BYTES = 512 * 1024 ** 2;

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

export async function exportClaudeTransfer(options: ExportOptions): Promise<ExportedBundle> {
  if (!(await isFolder(options.claudeHome)))
    throw new TransferExportError('no_claude_home', { path: options.claudeHome });
  const repo = options.projectPath;
  const home = options.home ?? null;
  const found = await findClaudeProject(options.claudeHome, repo);
  const parents = await findParentSources(options.claudeHome, repo, home);
  if (found === null && parents.length === 0) {
    const looked = slugCandidates([repo])[0] ?? '';
    throw new TransferExportError('no_claude_project', {
      path: repo,
      looked: path.join(options.claudeHome, 'projects', looked),
    });
  }
  const chooser = new ItemChooser({
    ...(options.exclude === undefined ? {} : { exclude: options.exclude }),
    plans: options.plans ?? true,
    ledger: options.ledger ?? true,
  });
  const draft = new BundleDraft(options.bounds, options.claudeHome, chooser);
  const plansOnly = options.plansOnly ?? false;
  // Order matters for the plans: memory, LEDGER.md and the transcripts name them before they are collected.
  const siblings =
    found === null
      ? []
      : await findSiblingFolders(options.claudeHome, repo, found.slug, options.worktrees ?? (await gitWorktrees(repo)));
  const wanted = (slug: string): boolean => options.sources === 'all' || (options.sources?.includes(slug) ?? false);
  let memoryFiles = found === null || plansOnly ? 0 : await collectMemory(draft, found.dir);
  const instructions = plansOnly
    ? { project: 0, user: false }
    : await collectInstructions(
        draft,
        repo,
        options.claudeHome,
        options.userInstructions,
        options.localInstructions ?? false,
      );
  const inherited = plansOnly || options.parentInstructions === false ? [] : await collectInherited(draft, repo, home);
  if (!plansOnly && options.parentInstructions === false)
    for (const [index, ancestor] of ancestorsOf(repo, home).entries())
      for (const file of CLAUDE_INHERITED_FILES)
        if ((await fileFacts(path.join(ancestor, file))) !== null)
          chooser.leaveOut('inherited_instructions', inheritedId(index + 1), 'part_off', null, null);
  const repoLedger = plansOnly ? null : await readRepoLedger(draft, repo);
  const transcripts =
    found === null
      ? { sessions: 0, turns: 0 }
      : { ...(await collectTranscripts(draft, found.dir, undefined, undefined, plansOnly)) };
  const mainSlug = found?.slug ?? claudeProjectSlug(repo);
  const sources: ClaudeTransferSourceRef[] = [
    found === null
      ? { slug: mainSlug, kind: 'main', path: repo, area: null, transcripts: 0, memoryFiles: 0, included: false }
      : {
          slug: found.slug,
          kind: 'main',
          path: repo,
          area: null,
          transcripts: await countTranscripts(found.dir),
          memoryFiles: await countMemory(found.dir),
          included: true,
        },
  ];
  for (const sibling of siblings) {
    const included = !plansOnly && wanted(sibling.slug);
    if (included) {
      memoryFiles += await collectMemory(draft, sibling.dir, claudeSourceMemoryDir(sibling.slug), {
        sourceSlug: sibling.slug,
      });
      const packed = await collectTranscripts(draft, sibling.dir, {
        slug: sibling.slug,
        kind: sibling.kind,
        area: sibling.area,
      });
      transcripts.sessions += packed.sessions;
      transcripts.turns += packed.turns;
    }
    sources.push({
      slug: sibling.slug,
      kind: sibling.kind,
      path: sibling.path,
      area: sibling.area,
      transcripts: sibling.transcripts,
      memoryFiles: sibling.memoryFiles,
      included,
    });
  }
  // Parent folders (D12): every matched item is offered; only the picked ones are packed.
  const picked = plansOnly ? 'none' : (options.parent ?? 'none');
  const parentRuns: { readonly parent: ParentSource; readonly only: ReadonlySet<string> }[] = [];
  for (const parent of plansOnly ? [] : parents) {
    const take = (kind: 'memory' | 'transcript' | 'workflow_run'): Set<string> => {
      const ids = new Set<string>();
      for (const item of parent.items.filter((one) => one.kind === kind)) {
        if (parentPicked(item, picked)) ids.add(item.id);
        else chooser.leaveOut(item.kind, item.id, 'parent_not_picked', null, parent.slug);
      }
      return ids;
    };
    const notes = take('memory');
    const sessions = take('transcript');
    const runs = take('workflow_run');
    const tag = { slug: parent.slug, kind: 'parent' as const, area: null };
    if (notes.size > 0)
      memoryFiles += await collectMemory(draft, parent.dir, claudeSourceMemoryDir(parent.slug), {
        sourceSlug: parent.slug,
        only: notes,
      });
    if (sessions.size > 0) {
      const packed = await collectTranscripts(draft, parent.dir, tag, sessions);
      transcripts.sessions += packed.sessions;
      transcripts.turns += packed.turns;
    }
    if (runs.size > 0) parentRuns.push({ parent, only: runs });
    const matchedBy: ClaudeParentMatchReason[] = [];
    for (const item of parent.items)
      for (const reason of item.reasons) if (!matchedBy.includes(reason)) matchedBy.push(reason);
    sources.push({
      slug: parent.slug,
      kind: 'parent',
      path: parent.path,
      area: null,
      transcripts: parent.items.filter((item) => item.kind === 'transcript').length,
      memoryFiles: parent.items.filter((item) => item.kind === 'memory').length,
      included: notes.size + sessions.size + runs.size > 0,
      parent: { workflowRuns: parent.items.filter((item) => item.kind === 'workflow_run').length, matchedBy },
    });
  }
  const plans = await collectPlans(draft, options.claudeHome);
  const built = buildLedger(draft, repoLedger, plans);
  const ledger = built !== null && chooser.keeps('ledger', 'ledger') ? built : null;
  if (ledger !== null) draft.json(P.ledger, ledger);
  const workflows = {
    ...(found === null || plansOnly ? { runs: 0, agents: 0 } : await collectWorkflows(draft, found.dir)),
  };
  for (const { parent, only } of parentRuns) {
    const counted = await collectWorkflows(draft, parent.dir, {
      source: { slug: parent.slug, kind: 'parent', area: null },
      only,
    });
    workflows.runs += counted.runs;
    workflows.agents += counted.agents;
  }
  const realRepo = await realpath(repo).catch(() => repo);
  const foreign = await foreignHints(
    [...draft.files].filter(([name]) => name.startsWith(`${P.memoryDir}/`) && !name.endsWith('/MEMORY.md')),
    [...new Set([repo, realRepo])],
    home,
  );
  const git =
    options.git === false || plansOnly
      ? null
      : await prepareGitTransfer(repo, {
          keepHistory: options.keepHistory ?? false,
          uncommitted: options.uncommitted ?? true,
          maxBytes: options.gitMaxBytes ?? GIT_MAX_BYTES,
        });
  draft.json(P.redactions, draft.redactor.redactions());

  const names = [...draft.files.keys()].sort();
  const files = names.map((name) => {
    const text = draft.files.get(name) ?? '';
    return { path: name, bytes: Buffer.byteLength(text), sha256: sha256(text) };
  });
  const manifest: ClaudeTransferManifest = {
    format: CLAUDE_TRANSFER_FORMAT,
    version: CLAUDE_TRANSFER_VERSION,
    exportedAt: options.now().toISOString(),
    exporter: options.exporter,
    source: { projectPath: repo, slug: mainSlug, claudeDir: options.claudeDirShown },
    parts: {
      memory: names.some((name) => name.startsWith(`${P.memoryDir}/`)),
      instructions: instructions.project > 0 || inherited.length > 0,
      userInstructions: instructions.user,
      plans: plans.length > 0,
      ledger: ledger !== null,
      workflows: workflows.runs > 0,
      transcripts: transcripts.sessions > 0,
    },
    counts: {
      memoryFiles,
      instructionFiles: instructions.project,
      plans: plans.length,
      ledger: ledger?.counts ?? { done: 0, inProgress: 0, open: 0 },
      workflowRuns: workflows.runs,
      agents: workflows.agents,
      transcripts: transcripts.sessions,
      turns: transcripts.turns,
    },
    bounds: options.bounds,
    secretScan: draft.redactor.summary(names.length),
    plans,
    files,
    truncated: draft.truncated,
    sources,
    choices: {
      parentInstructions: options.parentInstructions ?? true,
      uncommitted: options.uncommitted ?? true,
      keepHistory: options.keepHistory ?? false,
      parent: picked === 'all' || picked === 'none' ? picked : 'picked',
      exclude: [...(options.exclude ?? [])],
    },
    excluded: chooser.excluded(),
    foreign,
    inheritedInstructions: inherited,
    ...(git === null ? {} : { git: git.git }),
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const all = new Map<string, string>([
    [P.manifest, manifestText],
    ...names.map((name): [string, string] => [name, draft.files.get(name) ?? '']),
  ]);
  const zip = writeZip([...all].map(([name, text]) => ({ name, data: text })));
  if (zip.length > options.bounds.maxBundleBytes)
    throw new TransferExportError('too_large', { bytes: zip.length, max: options.bounds.maxBundleBytes });
  return {
    manifest,
    files: all,
    zip,
    claudeProjectDir: found?.dir ?? parents[0]?.dir ?? options.claudeHome,
    siblings,
    parents,
    git,
  };
}
