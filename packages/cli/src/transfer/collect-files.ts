/**
 * The bundle's file parts: Claude Code's memory folder (and any sibling folder the person picked), the repository's
 * instruction files (CLAUDE.md, AGENTS.md, `.claude/rules/**`; CLAUDE.local.md and the user-level file on opt-in), the plans the memory, LEDGER.md and transcripts name, and the ledger parsed from them
 * (src/api/contract/claude-transfer.ts › the bundle). Read only; every text through the draft's secret scan.
 */
import path from 'node:path';
import {
  CLAUDE_TRANSFER_PATHS as P,
  claudeLedgerCounts,
  parseClaudeLedger,
  type ClaudeLedger,
  type ClaudeLedgerLine,
  type ClaudeTransferPlanRef,
} from '../../../../src/api/contract/index.ts';
import { IgnoreMatcher } from '../../../../server/features/imports/ignore.ts';
import { gitExcludeText } from '../../../../server/features/imports/stage.ts';
import { rebuildPlan, type Rebuilt } from './plan-replay.ts';
import type { BundleDraft } from './draft.ts';
import { entries, fileFacts, readHead } from './read.ts';

const MEMORY_INDEX = 'MEMORY.md';
/** Folders a walk for instruction files never enters: Claude Code's own worktree copies of the repo. */
const SKIP_UNDER = ['.claude/worktrees'];
/** A walk this large stops (a repository's CLAUDE.md files are near its top; this bounds a pathological tree). */
const MAX_WALK_FOLDERS = 50_000;

/** How many memory notes (not the index) a Claude Code project folder holds. */
export async function countMemory(projectDir: string): Promise<number> {
  return (await entries(path.join(projectDir, 'memory'))).files.filter(
    (name) => name.endsWith('.md') && name !== MEMORY_INDEX,
  ).length;
}

/**
 * `memory/*.md`, MEMORY.md always kept, the rest by name up to the bound. Returns how many notes (not the index).
 * `bundleDir` is where they go in the bundle: `memory` for the repo's own folder, `memory/sources/<slug>` for a
 * sibling or parent folder the person picked (its index is left out: the notes are what count). `pick.only` narrows a
 * parent folder to the notes matched to the repo; an `--exclude`d note is left out (and recorded) either way.
 */
export async function collectMemory(
  draft: BundleDraft,
  projectDir: string,
  bundleDir: string = P.memoryDir,
  pick: { readonly sourceSlug?: string | null; readonly only?: ReadonlySet<string> } = {},
): Promise<number> {
  const folder = path.join(projectDir, 'memory');
  const main = bundleDir === P.memoryDir;
  const names = (await entries(folder)).files.filter((name) => name.endsWith('.md'));
  const sourceSlug = pick.sourceSlug ?? null;
  const notes = names.filter(
    (name) =>
      name !== MEMORY_INDEX &&
      (pick.only === undefined || pick.only.has(name)) &&
      draft.chooser.keeps('memory', name, sourceSlug),
  );
  const kept = notes.slice(0, draft.bounds.maxMemoryFiles);
  if (kept.length < notes.length) draft.cut(bundleDir, 'over_count', kept.length, notes.length);
  for (const name of [...(main && names.includes(MEMORY_INDEX) ? [MEMORY_INDEX] : []), ...kept]) {
    const bundled = `${bundleDir}/${name}`;
    await draft.packFile(bundled, path.join(folder, name), draft.bounds.maxFileBytes);
  }
  return kept.length;
}

/** The instruction files by name: `CLAUDE.local.md` only when the person opts in (it is private). */
const INSTRUCTION_NAMES = ['CLAUDE.md', 'AGENTS.md'] as const;
const LOCAL_NAME = 'CLAUDE.local.md';

/** Whether `relative` is inside a `.claude/rules` folder (at any depth) and is a markdown file. */
const isRulesFile = (relative: string): boolean => /(?:^|\/)\.claude\/rules\/.+\.md$/.test(relative);

/**
 * Every instruction file in the repository: CLAUDE.md and AGENTS.md at any depth, `.claude/rules/**` at any depth,
 * and CLAUDE.local.md on opt-in (`local`). The ignore lists apply (each folder's `.gitignore`, the default list and
 * the repository's own excludes: `.git/info/exclude`, `core.excludesFile`); other checkouts (a subfolder holding a
 * `.git` file or folder: linked worktrees, nested repositories) and links are left out. CLAUDE.local.md is looked for
 * even where `.gitignore` leaves it out (that is where it usually is), never in an ignored folder.
 */
export async function findInstructionFiles(
  repo: string,
  options: { readonly local?: boolean } = {},
): Promise<string[]> {
  const found: string[] = [];
  const excludes = await gitExcludeText(repo);
  const first = excludes === '' ? new IgnoreMatcher(true) : new IgnoreMatcher(true).with(excludes, '');
  const queue: { readonly dir: string; readonly matcher: IgnoreMatcher }[] = [{ dir: '', matcher: first }];
  let visited = 0;
  while (queue.length > 0 && visited < MAX_WALK_FOLDERS) {
    const { dir, matcher: parent } = queue.shift() ?? { dir: '', matcher: first };
    visited += 1;
    const here = await entries(path.join(repo, dir));
    // A nested repository (a submodule, another checkout) has its own instructions: not this project's.
    if (dir !== '' && (here.folders.includes('.git') || here.files.includes('.git'))) continue;
    let matcher = parent;
    if (here.files.includes('.gitignore')) {
      const text = (await readHead(path.join(repo, dir, '.gitignore'), 256 * 1024)).text;
      matcher = matcher.with(text, dir);
    }
    for (const name of here.files) {
      const relative = dir === '' ? name : `${dir}/${name}`;
      if (name === LOCAL_NAME) {
        if (options.local === true) found.push(relative);
        continue;
      }
      const wanted = INSTRUCTION_NAMES.some((known) => known === name) || isRulesFile(relative);
      if (wanted && !matcher.ignores(relative, false)) found.push(relative);
    }
    for (const name of here.folders) {
      const relative = dir === '' ? name : `${dir}/${name}`;
      if (name === '.git' || SKIP_UNDER.includes(relative) || matcher.ignores(relative, true)) continue;
      queue.push({ dir: relative, matcher });
    }
  }
  return found.sort();
}

/**
 * The repository's instruction files (`findInstructionFiles`), and the user-level one when asked. Each is packed at
 * its repo path whole (no size tripwire): the importer keeps a file the project holds in place and writes only a
 * missing one, scoped to its folder (server/features/claude-transfer/mapping.ts › placeInstruction). Returns the
 * project files' count.
 */
export async function collectInstructions(
  draft: BundleDraft,
  repo: string,
  claudeHome: string,
  userInstructions: boolean,
  localInstructions = false,
): Promise<{ readonly project: number; readonly user: boolean }> {
  const files = await findInstructionFiles(repo, { local: localInstructions });
  for (const relative of files)
    await draft.packFile(
      `${P.instructionsDir}/${relative}`,
      path.join(repo, ...relative.split('/')),
      draft.bounds.maxFileBytes,
    );
  let user = false;
  if (userInstructions) {
    const absolute = path.join(claudeHome, 'CLAUDE.md');
    if ((await fileFacts(absolute)) !== null) {
      await draft.packFile(P.userInstructions, absolute, draft.bounds.maxFileBytes);
      user = true;
    }
  }
  return { project: files.length, user };
}

export interface RepoLedger {
  readonly text: string;
  /** What the scan removed from it, by line (recorded in ledger.json where a line lands there). */
  readonly found: readonly { readonly line: number; readonly rule: string; readonly name: string }[];
}

/** The repository's LEDGER.md (redacted), whose lines join the ledger; null if none. */
export async function readRepoLedger(draft: BundleDraft, repo: string): Promise<RepoLedger | null> {
  const absolute = path.join(repo, 'LEDGER.md');
  if ((await fileFacts(absolute)) === null) return null;
  const head = await readHead(absolute, draft.bounds.maxPlanBytes);
  const redacted = draft.redactor.quiet(head.text);
  return { text: redacted.text, found: redacted.found };
}

/**
 * The plans the exported chats name (and no other: `draft.plans` is filled by the transcripts alone), by name up to
 * the bound, with where each was named. One still in `<claude home>/plans/` is read from there; one Claude Code has
 * deleted is rebuilt from the chats' own Write / Edit / MultiEdit / ExitPlanMode calls (`rebuilt` says how), and only
 * with neither a Write nor an ExitPlanMode is it left out with the reason `missing`. Either way the text goes through
 * the secret scan. A plan no chat names is never opened.
 */
export async function collectPlans(draft: BundleDraft, claudeHome: string): Promise<ClaudeTransferPlanRef[]> {
  const present: string[] = [];
  const rebuilt = new Map<string, Rebuilt>();
  for (const name of [...draft.plans.keys()].sort()) {
    if ((await fileFacts(path.join(claudeHome, 'plans', name))) !== null) {
      if (draft.chooser.keeps('plan', name)) present.push(name);
      continue;
    }
    const replay = rebuildPlan(draft.planCalls.get(name) ?? []);
    if (replay === null) {
      if (draft.chooser.plans) draft.chooser.leaveOut('plan', name, 'missing', null, null);
    } else if (draft.chooser.keeps('plan', name)) {
      rebuilt.set(name, replay);
      present.push(name);
    }
  }
  const kept = present.slice(0, draft.bounds.maxPlans);
  if (kept.length < present.length) draft.cut(P.plansDir, 'over_count', kept.length, present.length);
  const refs: ClaudeTransferPlanRef[] = [];
  for (const name of kept) {
    const bundled = `${P.plansDir}/${name}`;
    const replay = rebuilt.get(name);
    if (replay === undefined)
      await draft.packFile(bundled, path.join(claudeHome, 'plans', name), draft.bounds.maxPlanBytes);
    else draft.packText(bundled, replay.text, draft.bounds.maxPlanBytes);
    const mention = draft.plans.get(name);
    refs.push({
      path: bundled,
      original: mention?.original ?? name,
      referencedFrom: [...(mention?.referencedFrom ?? [])].filter((from) => from !== bundled).sort(),
      ...(replay === undefined ? {} : { rebuilt: replay.counts }),
    });
  }
  return refs;
}

/**
 * The ledger: the repository's LEDGER.md lines, then each plan's. A secret on a LEDGER.md line is recorded where it
 * lands (the ledger.json line's `text` or `detail`), since LEDGER.md itself is not in the bundle; one on a line that
 * is no checkbox line is in no bundle file. Null when no checkbox line was found.
 */
export function buildLedger(
  draft: BundleDraft,
  repoLedger: RepoLedger | null,
  plans: readonly ClaudeTransferPlanRef[],
): ClaudeLedger | null {
  const sources: string[] = [];
  const lines: ClaudeLedgerLine[] = [];
  if (repoLedger !== null) {
    const parsed = parseClaudeLedger(repoLedger.text, 'LEDGER.md');
    if (parsed.length > 0) sources.push('LEDGER.md');
    lines.push(...parsed);
  }
  for (const plan of plans) {
    const parsed = parseClaudeLedger(draft.files.get(plan.path) ?? '', plan.path);
    if (parsed.length > 0) sources.push(plan.path);
    lines.push(...parsed);
  }
  if (lines.length === 0) return null;
  for (const hit of repoLedger?.found ?? []) {
    const index = lines.findLastIndex((line) => line.source.path === 'LEDGER.md' && line.source.line <= hit.line);
    const owner = lines[index];
    if (owner === undefined) continue;
    const marker = `[secret:${hit.name}]`;
    const field =
      owner.source.line === hit.line ? 'text' : owner.detail.some((row) => row.includes(marker)) ? 'detail' : null;
    if (field !== null)
      draft.redactor.record({
        path: P.ledger,
        line: null,
        field: `lines[${String(index)}].${field}`,
        rule: hit.rule,
        name: hit.name,
      });
  }
  return { sources, lines, counts: claudeLedgerCounts(lines) };
}
