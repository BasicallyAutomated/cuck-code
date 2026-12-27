/**
 * The transfer over a Nested-game-shaped FIXTURE (./fixtures/nested-game.ts; never the real folders or ~/.claude): a repo
 * nested in another checkout, in a folder that one's .gitignore excludes, with a space in its name, no Claude Code
 * folder of its own (its history is in the parent's), uncommitted work and gitignored local data (D11–D14, D16's
 * neighbour: the nested repo is its own project). It proves:
 *
 *  - the export proceeds with no Claude Code folder of its own, and offers the parent's chats, notes and run that
 *    worked in the repo, never the unrelated ones (D12); `--exclude` drops a named note (D11);
 *  - the parent's CLAUDE.md (over 160k characters) is carried whole and marked oversized (D13);
 *  - the repo's git goes with its history, `main` at the real HEAD and the 3 uncommitted files on
 *    `claude-transfer/uncommitted`, RawAssets/ nowhere; the repo itself is not written (D14);
 *  - the variant whose history held a token falls back to HEAD only and names commit and path, never the value;
 *  - the nested repo resolves to its own project, never an area of the parent.
 *
 * Negative controls: the old path (no parent folder to match: `no_claude_project`), and a chooser that ignores
 * `--exclude` (the excluded note is then packed, which the main assertion refuses).
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_PATHS as P,
  CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
  claudeInheritedInstructionPath,
  claudeSourceMemoryDir,
  type ClaudeWorkflowRun,
} from '../../../src/api/contract/index.ts';
import { claudeTransferManifestSchema } from '../../../src/api/worker/http/claude-transfer.ts';
import { IMPORT_GIT_BUNDLE } from '../../../server/features/imports/git-bundle.ts';
import { setupClaudeProject } from '../src/claude/setup.ts';
import { resolveFolder } from '../src/link.ts';
import { ItemChooser } from '../src/transfer/choose.ts';
import {
  exportClaudeTransfer,
  TransferExportError,
  type ExportedBundle,
  type ExportOptions,
} from '../src/transfer/export.ts';
import { zipFolder } from '../src/transfer/project.ts';
import { summaryLines } from '../src/transfer/summary.ts';
import { DEFAULT_ZIP_LIMITS, extractZip } from '../../../server/features/imports/zip.ts';
import {
  bigClaudeMd,
  FAKE_TOKEN,
  gitIn,
  makeNestedGame,
  put,
  RUN_ID,
  SESSION_IN,
  SESSION_OTHER,
  SESSION_TOOLS,
  type NestedGameFixture,
} from './fixtures/nested-game.ts';

const NOW = new Date('2026-11-21T12:00:00Z');

const optionsFor = (f: NestedGameFixture, extra: Partial<ExportOptions> = {}): ExportOptions => ({
  projectPath: f.nested,
  claudeHome: f.claudeHome,
  claudeDirShown: '<fixture>',
  bounds: CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  userInstructions: false,
  home: f.home,
  exporter: 'test',
  now: () => NOW,
  ...extra,
});

/** What the nested repo's git holds, to show the export wrote nothing there. */
const repoState = (f: NestedGameFixture): string =>
  [
    gitIn(f.nested, 'for-each-ref'),
    gitIn(f.nested, 'status', '--porcelain=v1', '--untracked-files=all'),
    gitIn(f.nested, 'count-objects', '-v'),
  ].join('\n');

/** A clone of a bundle, for reading what it holds. */
async function cloneOf(bundle: Buffer): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-nested-game-clone-'));
  await writeFile(path.join(dir, 'repo.bundle'), bundle);
  gitIn(dir, 'clone', '-q', '--mirror', path.join(dir, 'repo.bundle'), path.join(dir, 'clone.git'));
  return path.join(dir, 'clone.git');
}

describe('the transfer of a Nested-game-shaped nested repo (D11–D14)', () => {
  let f: NestedGameFixture;
  let offered: ExportedBundle;
  let picked: ExportedBundle;
  let before = '';
  let after = '';

  beforeAll(async () => {
    f = await makeNestedGame();
    before = repoState(f);
    offered = await exportClaudeTransfer(optionsFor(f));
    picked = await exportClaudeTransfer(optionsFor(f, { parent: 'all', exclude: ['scratch_*'] }));
    after = repoState(f);
  }, 120_000);

  afterAll(async () => {
    await rm(f.base, { recursive: true, force: true });
  });

  it('proceeds with no Claude Code folder of its own and offers only the parent items that worked in the repo', () => {
    const [main, parent] = offered.manifest.sources ?? [];
    expect(main).toMatchObject({ kind: 'main', path: f.nested, included: false, transcripts: 0, memoryFiles: 0 });
    expect(parent).toMatchObject({ kind: 'parent', slug: f.parentSlug, path: f.parent, included: false });
    expect(parent?.transcripts).toBe(2);
    expect(parent?.memoryFiles).toBe(2);
    expect(parent?.parent?.workflowRuns).toBe(1);
    expect([...(parent?.parent?.matchedBy ?? [])].sort()).toEqual(
      ['agents_worked_in', 'cwd_inside', 'names_repo_folder', 'names_repo_path', 'tool_paths'].sort(),
    );
    const items = offered.parents[0]?.items.map((item) => `${item.kind}:${item.id}`).sort();
    expect(items).toEqual(
      [
        `memory:scratch_nested_game.md`,
        `memory:nested_game_notes.md`,
        `transcript:${SESSION_IN}`,
        `transcript:${SESSION_TOOLS}`,
        `workflow_run:${RUN_ID}`,
      ].sort(),
    );
    // Offered, not packed: nothing of the parent's is in the bundle until it is picked.
    expect([...offered.files.keys()].some((name) => name.startsWith(`${P.transcriptsDir}/`))).toBe(false);
    const summary = summaryLines(offered, offered.claudeProjectDir).join('\n');
    expect(summary).toContain(f.parent);
    expect(summary).toContain(SESSION_IN.slice(0, 8));
    expect(summary).toContain(SESSION_TOOLS.slice(0, 8));
    expect(summary).not.toContain(SESSION_OTHER.slice(0, 8));
    expect(summary).not.toContain('hub_deploy');
    expect(summary).toContain('--parent');
    expect(claudeTransferManifestSchema.parse(offered.manifest)).toEqual(offered.manifest);
  });

  it('packs the picked parent items, tagged, and leaves the --exclude-d note out', () => {
    const names = [...picked.files.keys()];
    const notes = claudeSourceMemoryDir(f.parentSlug);
    expect(names).toContain(`${notes}/nested_game_notes.md`);
    expect(names).not.toContain(`${notes}/scratch_nested_game.md`);
    expect(names).not.toContain(`${notes}/hub_deploy.md`);
    expect(names).toContain(`${P.transcriptsDir}/${SESSION_IN}.json`);
    expect(names).toContain(`${P.transcriptsDir}/${SESSION_TOOLS}.json`);
    expect(names).not.toContain(`${P.transcriptsDir}/${SESSION_OTHER}.json`);
    const run = JSON.parse(picked.files.get(`${P.workflowsDir}/${RUN_ID}/run.json`) ?? '{}') as ClaudeWorkflowRun;
    expect(run.source).toEqual({ slug: f.parentSlug, kind: 'parent', area: null });
    expect(picked.manifest.excluded).toContainEqual({
      kind: 'memory',
      id: 'scratch_nested_game.md',
      reason: 'pattern',
      pattern: 'scratch_*',
      sourceSlug: f.parentSlug,
    });
    expect(picked.manifest.choices).toMatchObject({ parent: 'all', exclude: ['scratch_*'] });
    // The note names the hub as well: it may belong to another project.
    expect(picked.manifest.foreign).toEqual([{ path: `${notes}/nested_game_notes.md`, otherRepo: f.parent }]);
    const summary = summaryLines(picked, picked.claudeProjectDir).join('\n');
    expect(summary).toContain('scratch_nested_game');
    expect(summary).toContain('--exclude scratch_*');
  });

  it('carries the parent CLAUDE.md whole, marked as inherited and oversized', () => {
    const where = claudeInheritedInstructionPath(4, 'CLAUDE.md');
    expect(picked.files.get(where)).toBe(bigClaudeMd());
    expect(picked.manifest.inheritedInstructions).toEqual([
      {
        path: where,
        original: path.join(f.parent, 'CLAUDE.md'),
        depth: 4,
        file: 'CLAUDE.md',
        bytes: Buffer.byteLength(bigClaudeMd()),
        oversized: true,
      },
    ]);
    expect(picked.manifest.parts.instructions).toBe(true);
  });

  it('leaves the inherited instructions out with --no-parent-instructions, and says so', async () => {
    const skipped = await exportClaudeTransfer(optionsFor(f, { parentInstructions: false, git: false }));
    expect([...skipped.files.keys()].some((name) => name.startsWith(`${P.inheritedDir}/`))).toBe(false);
    expect(skipped.manifest.inheritedInstructions).toEqual([]);
    expect(skipped.manifest.excluded).toContainEqual({
      kind: 'inherited_instructions',
      id: 'inherited-4',
      reason: 'part_off',
      pattern: null,
      sourceSlug: null,
    });
  });

  it('carries the history, main at HEAD, the uncommitted work on its branch, and never RawAssets', async () => {
    const git = picked.manifest.git;
    expect(git?.history).toMatchObject({
      mode: 'kept',
      reason: null,
      commits: f.commits.length,
      tags: 1,
      findings: [],
    });
    expect(git?.head).toEqual({ branch: 'main', commit: f.commits.at(-1) });
    expect(git?.nestedIn).toBe(f.parent);
    expect(git?.bundle).toBeNull();
    expect(git?.uncommitted).toMatchObject({
      branch: CLAUDE_TRANSFER_UNCOMMITTED_BRANCH,
      modified: 3,
      deleted: 0,
      untracked: 0,
    });
    const bundle = picked.git?.bundle;
    if (bundle === null || bundle === undefined) throw new Error('no git bundle');
    const clone = await cloneOf(bundle);
    expect(gitIn(clone, 'rev-parse', 'refs/heads/main').trim()).toBe(f.commits.at(-1));
    expect(gitIn(clone, 'rev-list', '--count', 'refs/heads/main').trim()).toBe(String(f.commits.length));
    expect(gitIn(clone, 'rev-parse', `refs/heads/${CLAUDE_TRANSFER_UNCOMMITTED_BRANCH}^`).trim()).toBe(
      f.commits.at(-1),
    );
    const changed = gitIn(
      clone,
      'diff',
      '--name-only',
      'refs/heads/main',
      `refs/heads/${CLAUDE_TRANSFER_UNCOMMITTED_BRANCH}`,
    );
    expect(changed.trim().split('\n').sort()).toEqual(
      ['docs/HANDOFF.md', 'games/dir with space/level 1.txt', 'src/arena.ts'].sort(),
    );
    const everything = gitIn(clone, 'ls-tree', '-r', '--name-only', `refs/heads/${CLAUDE_TRANSFER_UNCOMMITTED_BRANCH}`);
    expect(everything).not.toContain('RawAssets');
    // The folder import's zip: the last commit's files and the bundle, RawAssets nowhere.
    const zipped = await zipFolder(f.nested, bundle);
    expect(zipped.history).toBe(true);
    const out = await mkdtemp(path.join(os.tmpdir(), 'cc-nested-game-zip-'));
    const zipFile = path.join(out, 'a.zip');
    await writeFile(zipFile, zipped.zip);
    await extractZip(zipFile, path.join(out, 'x'), DEFAULT_ZIP_LIMITS);
    const files = execFileSync('find', ['.', '-type', 'f'], { cwd: path.join(out, 'x') }).toString();
    expect(files).toContain(IMPORT_GIT_BUNDLE);
    expect(files).toContain('games/dir with space/level 1.txt');
    expect(files).not.toContain('RawAssets');
    await rm(out, { recursive: true, force: true });
    await rm(path.dirname(clone), { recursive: true, force: true });
    // Read only: no ref, no object, no status line changed in the repository.
    expect(after).toBe(before);
  });

  it('resolves the nested repo to its own project, never an area of the parent', async () => {
    const links = [{ folder: f.parent, projectId: 'p-hub' }];
    expect(await resolveFolder({ folder: f.nested, local: links, home: f.home })).toBeNull();
    expect((await resolveFolder({ folder: path.join(f.parent, 'apps'), local: links, home: f.home }))?.projectId).toBe(
      'p-hub',
    );
  });

  it('negative control: with no parent folder to match, it is the old no_claude_project refusal', async () => {
    const empty = await mkdtemp(path.join(os.tmpdir(), 'cc-nested-game-empty-'));
    await writeFile(path.join(empty, 'x'), '');
    await expect(exportClaudeTransfer(optionsFor(f, { claudeHome: empty }))).rejects.toMatchObject({
      code: 'no_claude_project',
    });
    await expect(exportClaudeTransfer(optionsFor(f, { claudeHome: empty }))).rejects.toBeInstanceOf(
      TransferExportError,
    );
    await rm(empty, { recursive: true, force: true });
  });

  it('negative control: a chooser that ignores --exclude packs the note the main assertion refuses', async () => {
    const spy = vi.spyOn(ItemChooser.prototype, 'matching').mockReturnValue(null);
    try {
      const mutant = await exportClaudeTransfer(optionsFor(f, { parent: 'all', exclude: ['scratch_*'], git: false }));
      expect([...mutant.files.keys()]).toContain(`${claudeSourceMemoryDir(f.parentSlug)}/scratch_nested_game.md`);
    } finally {
      spy.mockRestore();
    }
  });
});

describe('a nested repo whose history once held a token (D14)', () => {
  let f: NestedGameFixture;
  let bundle: ExportedBundle;

  beforeAll(async () => {
    f = await makeNestedGame({ secret: true });
    bundle = await exportClaudeTransfer(optionsFor(f));
  }, 120_000);

  afterAll(async () => {
    await rm(f.base, { recursive: true, force: true });
  });

  it('falls back to HEAD only and names commit and path, never the value', async () => {
    const git = bundle.manifest.git;
    expect(git?.history.mode).toBe('head_only');
    expect(git?.history.reason).toBe('secret_found');
    expect(git?.history.findings.map(({ commit, path: file }) => ({ commit, file }))).toEqual([
      { commit: f.secretCommit, file: 'config/keys.txt' },
    ]);
    expect(git?.history.findings[0]?.rule).toBe('github-token');
    const text = `${JSON.stringify(bundle.manifest)}\n${summaryLines(bundle, bundle.claudeProjectDir).join('\n')}`;
    expect(text).toContain('config/keys.txt');
    expect(text).toContain((f.secretCommit ?? '').slice(0, 12));
    expect(text).not.toContain(FAKE_TOKEN);
    expect(text).toContain('--keep-history');
    const carried = bundle.git?.bundle;
    if (carried === null || carried === undefined) throw new Error('no git bundle');
    expect(carried.includes(Buffer.from(FAKE_TOKEN))).toBe(false);
    const clone = await cloneOf(carried);
    expect(gitIn(clone, 'rev-list', '--count', 'refs/heads/main').trim()).toBe('1');
    expect(gitIn(clone, 'rev-parse', 'refs/heads/main^{tree}').trim()).toBe(
      gitIn(f.nested, 'rev-parse', 'HEAD^{tree}').trim(),
    );
    expect(gitIn(clone, 'rev-parse', `refs/heads/${CLAUDE_TRANSFER_UNCOMMITTED_BRANCH}^`).trim()).toBe(
      gitIn(clone, 'rev-parse', 'refs/heads/main').trim(),
    );
    await rm(path.dirname(clone), { recursive: true, force: true });
  });

  it('carries the history anyway with --keep-history', async () => {
    const kept = await exportClaudeTransfer(optionsFor(f, { keepHistory: true }));
    expect(kept.manifest.git?.history).toMatchObject({ mode: 'kept', reason: null, commits: f.commits.length });
    expect(kept.manifest.git?.history.findings).toHaveLength(1);
  });
});

describe('claude setup in an AutoHUB-shaped checkout that tracks its local settings (D16)', () => {
  let f: NestedGameFixture;
  const LOCAL = '.claude/settings.local.json';
  const tracked = () => gitIn(f.parent, 'ls-files').trim().split('\n').sort();

  beforeAll(async () => {
    f = await makeNestedGame();
    await put(f.parent, {
      [LOCAL]: '{"permissions":{"allow":["Bash(ls)"]}}\n',
      '.claude/settings.json': '{}\n',
      '.mcp.json': '{"mcpServers":{}}\n',
    });
    gitIn(f.parent, 'add', '-A');
    gitIn(f.parent, 'commit', '-q', '-m', 'settings');
  }, 120_000);

  afterAll(async () => {
    await rm(f.base, { recursive: true, force: true });
  });

  it('refuses a tracked settings.local.json (and a tracked .mcp.json that would name the project), writing nothing', async () => {
    const before = await readFile(path.join(f.parent, LOCAL), 'utf8');
    const result = await setupClaudeProject(f.parent, 'p-hub');
    expect(result.refused).toEqual([LOCAL, '.mcp.json']);
    expect(result.wrote).toEqual([]);
    expect(await readFile(path.join(f.parent, LOCAL), 'utf8')).toBe(before);
    expect(await readFile(path.join(f.parent, '.mcp.json'), 'utf8')).toBe('{"mcpServers":{}}\n');
    expect((await setupClaudeProject(f.parent, 'p-hub', { mcp: false })).refused).toEqual([LOCAL]);
  });

  it('--untrack stops tracking that one file only, keeps it out of git, then writes the hooks', async () => {
    const before = tracked();
    const result = await setupClaudeProject(f.parent, 'p-hub', { untrack: true, mcp: false });
    expect(result.untracked).toEqual([LOCAL]);
    expect(result.refused).toBeUndefined();
    expect(result.wrote).toContain(LOCAL);
    expect(before.filter((file) => !tracked().includes(file))).toEqual([LOCAL]);
    expect(gitIn(f.parent, 'diff', '--cached', '--name-status').trim()).toBe(`D\t${LOCAL}`);
    // Ignored now, as the person's own git sees it (their global excludes count; info/exclude has it otherwise).
    expect(execFileSync('git', ['check-ignore', LOCAL], { cwd: f.parent }).toString().trim()).toBe(LOCAL);
    const settings = await readFile(path.join(f.parent, LOCAL), 'utf8');
    expect(settings).toContain('--project p-hub');
    expect(settings).toContain('Bash(ls)');
  });
});
