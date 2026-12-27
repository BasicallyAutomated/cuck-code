/**
 * Proof of the areas import (2026-11-21: a monorepo stays ONE project, each sub-project an AREA), end to end in
 * LOCAL mode: the CLI's export over an AutoHUB-shaped FIXTURE repo and a FIXTURE Claude Code home (both under a temp
 * folder; never the real ~/.claude), the import's staging into the project folder, then the engine's apply through
 * the real route. After it:
 *
 *  - no nested instruction file the project holds is copied into rules (they stay in place and load by folder); the
 *    one nested file missing from the tree is a rules file scoped with `paths:` frontmatter, never an always-on rule;
 *  - the areas are suggested and reported: `plugins/tabletop` suggested, `plugins/fixturegame` ignored (a fixture),
 *    nothing from `.claude/worktrees` or a linked worktree;
 *  - the `.serena/memories/kiosk/x.md` note is a project memory note with the `apps/kiosk` area; a Claude memory note
 *    naming `plugins/tabletop` gets that area; one naming an ssh host waits in review; the worktree's copy of a note
 *    is one note;
 *  - the sibling Claude Code folders (a subfolder key, a worktree key) are offered with their counts, and when picked
 *    their transcripts come across, the subfolder's tagged with its area; a look-alike key (`<repo>-old`) is not one;
 *  - `.claude/worktrees/**`, a linked worktree inside the repo and a `.git/info/exclude`d folder are never walked.
 *
 * Negative control: put back the old mapping (every nested CLAUDE.md copied into `<app>/rules/claude/` with a prose
 * header, i.e. `placeInstruction(…, inTree = false)` for all) and the rules assertions fail.
 */
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CLAUDE_TRANSFER_DEFAULT_BOUNDS,
  CLAUDE_TRANSFER_PATHS,
  claudeProjectSlug,
  type ClaudeHistory,
  type ClaudeTransfer,
  type SharedMemoryPage,
} from '../../../src/api/contract/index.ts';
import { exportClaudeTransfer, type ExportedBundle } from '../../../packages/cli/src/transfer/export.ts';
import { summaryLines } from '../../../packages/cli/src/transfer/summary.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { LOCAL_MODULES } from '../index.ts';
import { copyPlan, planTree } from '../imports/stage.ts';
import { rulePaths } from './mapping.ts';

const TOKEN = 'local-areas-import-token-0123456789abcdef';
const CHUNK = 1024 * 1024;
const NOW = new Date('2026-11-21T10:00:00Z');

async function put(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [relative, text] of Object.entries(files)) {
    const target = path.join(root, ...relative.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  }
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Fixture', ...args], {
    cwd,
    stdio: 'pipe',
    env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' },
  }).toString();

const json = (value: unknown) => `${JSON.stringify(value)}\n`;

/** A Claude Code session transcript: one user and one assistant turn, written in `cwd`. */
const transcript = (cwd: string, said: string) =>
  json({ type: 'user', cwd, timestamp: '2026-11-20T09:00:00Z', message: { content: said } }) +
  json({
    type: 'assistant',
    cwd,
    timestamp: '2026-11-20T09:01:00Z',
    message: { id: `m-${String(said.length)}`, content: [{ type: 'text', text: `Done: ${said}` }] },
  });

const memory = (name: string, description: string, body: string) =>
  `---\nname: ${name}\ndescription: ${description}\nmetadata:\n  type: project\n---\n${body}\n`;

/** The AutoHUB-shaped repo: workspace globs, nested CLAUDE.md files, plugins (one a fixture), Serena notes. */
const REPO_FILES: Readonly<Record<string, string>> = {
  'CLAUDE.md': '# Hub\n\nThe platform. Detailed rules live in the nested CLAUDE.md files.\n',
  'package.json': json({ name: 'fixture-hub', private: true }),
  'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n  - 'plugins/*'\n",
  'apps/server/package.json': json({ name: '@hub/server' }),
  'apps/server/src/modules/media/CLAUDE.md': '# Media\n\nMEDIA-RULE: every byte goes through the stream sink.\n',
  'apps/server/src/modules/coursework/CLAUDE.md': '# Coursework\n\nCOURSEWORK-RULE: quantities are computed at read time.\n',
  'apps/server/src/modules/email/CLAUDE.md': '# Email\n\nEMAIL-RULE: mail is ciphertext at rest.\n',
  'apps/server/src/index.ts': 'export const server = 1;\n',
  'apps/kiosk/package.json': json({ name: '@hub/kiosk' }),
  'apps/kiosk/src/main.ts': 'export const kiosk = 1;\n',
  'plugins/tabletop/package.json': json({ name: 'tabletop', description: 'A tabletop game' }),
  'plugins/tabletop/README.md': '# Tabletop\n',
  'plugins/tabletop/AGENTS.md': '# Tabletop\n\nTABLETOP-RULE: pieces are inventory items.\n',
  'plugins/fixturegame/package.json': json({ name: 'fixturegame', private: true }),
  '.serena/memories/kiosk/x.md':
    '# Frame stall\n\nThe dashboard froze after Stop: a frame-pipeline stall, not a dead page.\n',
  '.gitignore': 'node_modules/\n',
};

describe('the areas import (a monorepo with sub-projects, from Claude Code)', () => {
  let base = '';
  let repo = '';
  let claudeHome = '';
  let worktree = '';
  let t: TestServer;
  let projectId = '';
  let dir = '';
  let bundle: ExportedBundle;
  let offered: ExportedBundle;
  let transfer: ClaudeTransfer;
  let copied: readonly string[] = [];
  const config = () => t.built.services.config;

  const request = (method: string, url: string, body?: unknown) =>
    t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
  async function call<T>(method: string, url: string, body?: unknown, status = 200): Promise<T> {
    const response = await request(method, url, body);
    expect(response.statusCode, response.body).toBe(status);
    return response.json<T>();
  }
  async function upload(bytes: Uint8Array): Promise<string> {
    const { uploadId } = await call<{ uploadId: string }>('POST', '/v1/uploads', {
      name: 'claude-transfer.zip',
      mimeType: 'application/zip',
      sizeBytes: bytes.length,
    });
    for (let index = 0, offset = 0; offset < bytes.length; index += 1, offset += CHUNK) {
      const chunk = await t.request('PUT', `/v1/uploads/${uploadId}/chunks/${String(index)}`, {
        token: TOKEN,
        body: bytes.subarray(offset, offset + CHUNK),
      });
      expect(chunk.statusCode, chunk.body).toBe(204);
    }
    expect((await request('POST', `/v1/uploads/${uploadId}/complete`)).statusCode).toBe(200);
    return uploadId;
  }

  beforeAll(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'cc-areas-import-'));
    repo = path.join(base, 'hub');
    worktree = path.join(base, 'hub-lane');
    claudeHome = path.join(base, 'claude-home');
    await put(repo, REPO_FILES);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'add', '-A');
    git(repo, 'commit', '-q', '-m', 'fixture');
    // Hidden only by the repo's own exclude file, as AutoHUB hides .lane/ and .claude/worktrees/.
    await put(repo, { '.git/info/exclude': '.lane/\n', '.lane/CLAUDE.md': '# LANE-COPY\n' });
    // Claude Code's own worktree copy of the repo (its own CLAUDE.md and a package that would look like an area).
    await put(repo, {
      '.claude/worktrees/copy/CLAUDE.md': '# WORKTREE-COPY\n',
      '.claude/worktrees/copy/plugins/ghost/package.json': json({ name: 'ghost' }),
    });
    // Linked worktrees: one outside the repo (the lane), one inside it (a `.git` FILE marks it).
    git(repo, 'worktree', 'add', '-q', worktree, '-b', 'lane');
    git(repo, 'worktree', 'add', '-q', path.join(repo, 'inner-wt'), '-b', 'inner');

    const projects = path.join(claudeHome, 'projects');
    const main = path.join(projects, claudeProjectSlug(repo));
    await put(main, {
      'memory/MEMORY.md': '- [Tabletop](project_tabletop.md)\n',
      'memory/project_tabletop.md': memory(
        'Tabletop plugin',
        'the Pi freeze',
        'plugins/tabletop freezes the Pi when the board has more than 200 pieces.',
      ),
      'memory/reference_staging.md': memory('Staging box', 'how to reach it', 'Reach it with ssh admin@10.20.30.40.'),
      'memory/project_platform.md': memory('Platform', 'the release rule', 'Bump the version on every release.'),
      'main-session.jsonl': transcript(repo, 'release the platform'),
    });
    const subfolder = path.join(projects, claudeProjectSlug(path.join(repo, 'plugins', 'tabletop')));
    await put(subfolder, {
      'memory/project_dice.md': memory('Dice', 'how dice roll', 'Dice rolls are seeded per lobby.'),
      'sub-session.jsonl': transcript(path.join(repo, 'plugins', 'tabletop'), 'fix the dice'),
    });
    const lane = path.join(projects, claudeProjectSlug(worktree));
    await put(lane, {
      // The same note the main key holds: one note after the import.
      'memory/project_tabletop.md': memory(
        'Tabletop plugin',
        'the Pi freeze',
        'plugins/tabletop freezes the Pi when the board has more than 200 pieces.',
      ),
      'lane-session.jsonl': transcript(worktree, 'lane work'),
    });
    // Shares the repo's slug as a prefix but is another folder: never a sibling.
    await put(path.join(projects, `${claudeProjectSlug(repo)}-old`), {
      'old-session.jsonl': transcript(`${repo}-old`, 'old repo'),
    });

    const options = {
      projectPath: repo,
      claudeHome,
      claudeDirShown: '<fixture>',
      bounds: CLAUDE_TRANSFER_DEFAULT_BOUNDS,
      userInstructions: false,
      exporter: 'test',
      now: () => NOW,
    };
    offered = await exportClaudeTransfer(options);
    bundle = await exportClaudeTransfer({ ...options, sources: 'all' });

    t = await testServer(
      {
        LOCAL_TOKEN: TOKEN,
        PROJECTS_ROOT: path.join(base, 'projects-root'),
        UPLOAD_CHUNK_BYTES: String(CHUNK),
        UPLOAD_MAX_BYTES: String(64 * 1024 * 1024),
      },
      LOCAL_MODULES,
    );
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Hub', source: { kind: 'empty' } }))
      .id;
    const principal = await localPrincipal(t.handle.db, new Date());
    dir = (
      await transaction(t.built.services.db, (db) => openForCode(db, t.built.services, principal, projectId, 'work'))
    ).dir;
    // The import's staging: what a folder import of the repo copies into the project.
    const plan = await planTree(repo, { maxFiles: 10_000, maxBytes: 64 * 1024 * 1024 });
    copied = plan.files.map((file) => file.relative).filter((one) => !one.startsWith('.git/'));
    await copyPlan(repo, dir, plan, () => undefined);
    // One nested file the project no longer holds: the transfer is its only copy.
    await rm(path.join(dir, 'apps', 'server', 'src', 'modules', 'email', 'CLAUDE.md'));

    const response = await request('POST', `/v1/code/projects/${projectId}/claude-transfers`, {
      uploadId: await upload(bundle.zip),
    });
    expect(response.statusCode, response.body).toBe(200);
    transfer = response.json<ClaudeTransfer>();
  }, 180_000);

  afterAll(async () => {
    await t.close();
    await rm(base, { recursive: true, force: true });
  });

  it('staging and the export never walk .claude/worktrees, a linked worktree or an excluded folder', () => {
    for (const files of [copied, [...bundle.files.keys()]]) {
      expect(files.some((one) => one.includes('.claude/worktrees'))).toBe(false);
      expect(files.some((one) => one.includes('inner-wt'))).toBe(false);
      expect(files.some((one) => one.includes('.lane/'))).toBe(false);
    }
    expect(copied).toContain('apps/server/src/modules/media/CLAUDE.md');
    const packed = [...bundle.files.keys()].filter((one) =>
      one.startsWith(`${CLAUDE_TRANSFER_PATHS.instructionsDir}/`),
    );
    expect(packed.map((one) => one.slice(CLAUDE_TRANSFER_PATHS.instructionsDir.length + 1)).sort()).toEqual([
      'CLAUDE.md',
      'apps/server/src/modules/coursework/CLAUDE.md',
      'apps/server/src/modules/email/CLAUDE.md',
      'apps/server/src/modules/media/CLAUDE.md',
      'plugins/tabletop/AGENTS.md',
    ]);
  });

  it('no nested instruction file is copied into always-on rules; a missing one is scoped by paths:', async () => {
    expect(transfer.status).toBe('done');
    expect(transfer.warnings).toEqual([]);
    expect(transfer.applied?.rules).toEqual({ written: 1, alreadyRead: 4 });
    const rulesDir = path.join(dir, ...config().APP_FOLDER.split('/'), 'rules', 'claude');
    const written = (await readdir(rulesDir).catch(() => [])).sort();
    expect(written).toEqual(['apps__server__src__modules__email.md']);
    for (const name of written) {
      const text = await readFile(path.join(rulesDir, name), 'utf8');
      expect(rulePaths(text).paths).toEqual(['apps/server/src/modules/email/**']);
      expect(text).toContain('EMAIL-RULE');
    }
    const everyRule = (await Promise.all(written.map((name) => readFile(path.join(rulesDir, name), 'utf8')))).join(
      '\n',
    );
    for (const marker of ['MEDIA-RULE', 'COURSEWORK-RULE', 'TABLETOP-RULE', 'WORKTREE-COPY', 'LANE-COPY'])
      expect(everyRule).not.toContain(marker);
  });

  it('reports the areas: tabletop suggested, the fixture plugin ignored, no worktree copy', async () => {
    const areas = transfer.applied?.areas ?? [];
    expect(areas).toContainEqual({ path: 'plugins/tabletop', name: 'tabletop', kind: 'plugin', status: 'suggested' });
    expect(areas).toContainEqual({
      path: 'plugins/fixturegame',
      name: 'fixturegame',
      kind: 'plugin',
      status: 'ignored',
    });
    expect(areas.map((area) => area.path)).toEqual([
      'apps/kiosk',
      'apps/server',
      'plugins/fixturegame',
      'plugins/tabletop',
    ]);
    const report = await call<ClaudeTransfer>('GET', `/v1/code/projects/${projectId}/claude-transfers/${transfer.id}`);
    expect(report.applied?.areas).toEqual(areas);
  });

  it('places the notes: serena by its folder, tabletop by its path, a host in review, duplicates once', async () => {
    const page = await call<SharedMemoryPage>('GET', '/v1/memory/items?limit=100');
    const notes = page.memories.filter((note) => note.status !== 'forgotten');
    const find = (start: string) => notes.filter((note) => note.text.startsWith(start));
    expect(find('Frame stall')).toHaveLength(1);
    expect(find('Frame stall')[0]).toMatchObject({ area: 'apps/kiosk', anchor: { kind: 'project', id: projectId } });
    expect(find('Tabletop plugin')).toHaveLength(1);
    expect(find('Tabletop plugin')[0]?.area).toBe('plugins/tabletop');
    expect(find('Dice')[0]?.area).toBe('plugins/tabletop');
    expect(find('Platform')[0]?.area).toBeNull();
    expect(find('Staging box')).toEqual([]);
    const review = await call<SharedMemoryPage>('GET', '/v1/memory/items?limit=100&status=review');
    expect(review.memories.filter((note) => note.text.startsWith('Staging box'))).toMatchObject([
      { status: 'review', area: null, anchor: { kind: 'project', id: projectId } },
    ]);
    expect(transfer.applied?.memoryPlacement).toEqual({ scoped: 2, machine: 0, flagged: 1, duplicates: 1 });
    expect(transfer.applied?.toolMemory).toEqual({ notes: 1, documents: 0 });
  });

  it('offers the sibling Claude Code folders with counts; picked, their transcripts come across tagged', async () => {
    const siblings = (offered.manifest.sources ?? []).filter((source) => source.kind !== 'main');
    expect(siblings.map((source) => [source.kind, source.area, source.transcripts, source.included])).toEqual(
      expect.arrayContaining([
        ['subfolder', 'plugins/tabletop', 1, false],
        ['worktree', null, 1, false],
      ]),
    );
    expect(siblings).toHaveLength(2);
    expect(offered.manifest.counts.transcripts).toBe(1);
    const lines = summaryLines(offered, offered.claudeProjectDir).join('\n');
    expect(lines).toContain(claudeProjectSlug(path.join(repo, 'plugins', 'tabletop')));
    expect(lines).toContain('--source');

    const history = await call<ClaudeHistory>(
      'GET',
      `/v1/code/projects/${projectId}/claude-transfers/${transfer.id}/history`,
    );
    expect(history.transcripts).toHaveLength(3);
    const sub = history.transcripts.find((one) => one.source?.kind === 'subfolder');
    expect(sub?.source?.area).toBe('plugins/tabletop');
    expect(history.transcripts.find((one) => one.source?.kind === 'worktree')?.source?.area).toBeNull();
  });
});
