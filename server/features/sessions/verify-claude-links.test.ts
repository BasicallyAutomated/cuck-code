/**
 * Proof (cc/areas-link, 2026-11-21): plain `claude` runs in subfolders and worktrees of a linked checkout reach
 * this app, by explicit per-project setup (the hook registers its transcript), never by a scan of a home folder.
 * Through the REAL server (its database and routes) and a REAL git repository in a temp folder:
 *
 *   A REGISTERED   a transcript a worktree's run registered (outside every account folder of this app) becomes a
 *                  session of the MAIN project, with the run's focus and the confirmed area holding it
 *   B RESOLVED     an unregistered transcript under the account's folder, run in a worktree's
 *                  `plugins/tabletop/src`, resolves through the worktree's main checkout to the promoted area's own
 *                  project (its exact link wins over the repo root's), focus `src`; `--resume`'s answer names
 *                  where it ran
 *   C REMATCHED    a transcript in an unlinked repo stays unmatched, keeping its working folder; once the folder is
 *                  linked, the next pass makes it a session of that project, read from its first byte
 *   D CONFINED     a registration naming a file outside the person's Claude folders (another person's
 *                  `~/.claude/projects`, a `..` walk out, a link inside the folder leading out) is refused with the
 *                  same 403 whether or not the file exists, and nothing is recorded or read
 *
 * Negative control: `CC_AREAS_LINK_MUTANT=exact-only` resolves by an exact link only (the old rule): B and C fail
 * (both stay unmatched). D's: the route without `confineTranscript` (review fix 2026-11-21) records the foreign file
 * and answers 200.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeFolderLinkList, RegisterClaudeTranscriptResult } from '../../../src/api/contract/index.ts';
import { ensureAccountFolders } from '../engines/sign-in.ts';
import { makeWorld, type World } from '../engines/testing/world.ts';
import { setExactOnlyResolution } from './claude-links.ts';
import { setPlainClaudeHome } from './claude-transcript-place.ts';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' },
  });

function repo(folder: string): void {
  for (const sub of ['apps/web', 'plugins/tabletop/src', 'sub']) mkdirSync(join(folder, sub), { recursive: true });
  writeFileSync(join(folder, 'apps', 'web', 'index.ts'), 'export {};\n');
  writeFileSync(join(folder, 'plugins', 'tabletop', 'src', 'game.ts'), 'export {};\n');
  writeFileSync(join(folder, 'sub', 'notes.md'), '# notes\n');
  git(folder, 'init', '-q');
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'init');
}

/** A Claude Code transcript as the real binary writes it, settled (old enough to read). */
function transcript(file: string, cwd: string, engineId: string, asks: readonly string[]): void {
  mkdirSync(join(file, '..'), { recursive: true });
  const at = Date.now() - 120_000;
  const line = (type: 'user' | 'assistant', content: unknown, n: number) =>
    `${JSON.stringify({
      parentUuid: null,
      isSidechain: false,
      cwd,
      sessionId: engineId,
      type,
      message: type === 'user' ? { role: 'user', content } : { role: 'assistant', model: 'claude-x', content },
      uuid: randomUUID(),
      timestamp: new Date(at + n).toISOString(),
    })}\n`;
  writeFileSync(
    file,
    asks
      .map(
        (ask, i) => line('user', ask, i * 2) + line('assistant', [{ type: 'text', text: `done: ${ask}` }], i * 2 + 1),
      )
      .join(''),
  );
  const old = new Date(Date.now() - 60_000);
  utimesSync(file, old, old);
}

describe('linked folders, worktrees and registered transcripts', () => {
  let world: World;
  let base = '';
  let mono = '';
  let lane = '';
  let other = '';
  let xConfig = '';
  let areaId = '';

  const ok = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const answer = await world.http<T>(world.alice, method, url, body);
    if (answer.status !== 200) throw new Error(`${method} ${url}: ${String(answer.status)} ${answer.raw}`);
    return answer.json;
  };
  const sync = (projectId: string) => ok('POST', `/v1/code/projects/${projectId}/claude-code-sessions/sync`, {});
  const row = async (path: string) =>
    (
      await sql<{ origin: string; session_id: string | null; project_id: string | null; cwd: string | null }>`
        select origin, session_id, project_id, cwd from engine_claude_transcripts where path = ${path}
      `.execute(world.t.handle.db)
    ).rows[0];
  const session = async (id: string) =>
    (
      await sql<{ project_id: string; focus_path: string | null; area_id: string | null }>`
        select project_id, focus_path, area_id from agent_sessions where id = ${id}
      `.execute(world.t.handle.db)
    ).rows[0];
  const turns = async (id: string) =>
    Number(
      (
        await sql<{ n: number }>`select count(*) as n from agent_turns where session_id = ${id}`.execute(
          world.t.handle.db,
        )
      ).rows[0]?.n,
    );

  beforeAll(async () => {
    if (process.env['CC_AREAS_LINK_MUTANT'] === 'exact-only') setExactOnlyResolution(true);
    base = realpathSync(mkdtempSync(join(tmpdir(), 'claude-links-')));
    mono = join(base, 'mono');
    lane = join(base, 'mono-lane');
    other = join(base, 'other');
    // This machine's person's own Claude Code folder (their `~/.claude`).
    setPlainClaudeHome(join(base, 'plain-claude'));
    mkdirSync(mono, { recursive: true });
    repo(mono);
    git(mono, 'worktree', 'add', '-q', '-b', 'lane', lane);
    mkdirSync(other, { recursive: true });
    repo(other);
    world = await makeWorld({ LOCAL_SANDBOX: 'off', MEMORY_LEARN_QUIET_MS: '600000' });
    xConfig = (await ensureAccountFolders(world.accountsRoot, world.actor.orgId, world.x.id)).config;
    // The repo root is P1's (linked in place); `plugins/tabletop` was promoted to P2, linked in place too.
    await ok('PUT', `/v1/code/projects/${world.projects.p1}/folder-links`, { folder: mono });
    await ok('PUT', `/v1/code/projects/${world.projects.p2}/folder-links`, {
      folder: join(mono, 'plugins', 'tabletop'),
    });
    // P1 has a confirmed area at apps/web.
    areaId = randomUUID();
    await sql`
      insert into code_project_areas (id, project_id, path, name, kind, status, source, created_at)
      values (${areaId}, ${world.projects.p1}, 'apps/web', 'web', 'app', 'confirmed', 'workspace', ${new Date().toISOString()})
    `.execute(world.t.handle.db);
  }, 120_000);

  afterAll(async () => {
    setExactOnlyResolution(false);
    setPlainClaudeHome(null);
    await world.close();
    rmSync(base, { recursive: true, force: true });
  });

  it('lists the linked folders', async () => {
    const list = await ok<CodeFolderLinkList>('GET', '/v1/code/folder-links');
    expect(list.links.map((link) => link.folder).sort()).toEqual([mono, join(mono, 'plugins', 'tabletop')].sort());
  });

  it('A: a worktree run’s registered transcript is a session of the main project, with its focus and area', async () => {
    // Outside every account folder of this app: a plain `claude` run's own file, named by its hook.
    const engineId = randomUUID();
    const file = join(base, 'plain-claude', 'projects', 'mono-lane-apps-web', `${engineId}.jsonl`);
    transcript(file, join(lane, 'apps', 'web'), engineId, ['wire the web app']);
    const answer = await ok<RegisterClaudeTranscriptResult>(
      'POST',
      `/v1/code/projects/${world.projects.p1}/claude-transcripts`,
      { engineSessionId: engineId, transcriptPath: file, cwd: join(lane, 'apps', 'web'), focusPath: 'apps/web' },
    );
    expect(answer.areaId).toBe(areaId);
    const id = answer.sessionId ?? (await row(file))?.session_id ?? '';
    expect(id).not.toBe('');
    expect(await session(id)).toEqual({ project_id: world.projects.p1, focus_path: 'apps/web', area_id: areaId });
    expect(await turns(id)).toBe(1);
    // Registering again changes nothing.
    await ok('POST', `/v1/code/projects/${world.projects.p1}/claude-transcripts`, {
      engineSessionId: engineId,
      transcriptPath: file,
      cwd: join(lane, 'apps', 'web'),
      focusPath: 'apps/web',
    });
    expect((await row(file))?.session_id).toBe(id);
    expect(await turns(id)).toBe(1);
  });

  it('B: an unregistered worktree transcript resolves through the main checkout to the promoted area’s project', async () => {
    const engineId = randomUUID();
    const cwd = join(lane, 'plugins', 'tabletop', 'src');
    const file = join(xConfig, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${engineId}.jsonl`);
    transcript(file, cwd, engineId, ['move the dice']);
    await sync(world.projects.p2);
    const found = await row(file);
    expect(found?.origin).toBe('terminal');
    expect(found?.project_id).toBe(world.projects.p2);
    const id = found?.session_id ?? '';
    expect(await session(id)).toEqual({ project_id: world.projects.p2, focus_path: 'src', area_id: null });
    const resume = await ok<{ cwd: string | null }>('GET', `/v1/code/sessions/${id}/claude-code`);
    expect(resume.cwd).toBe(cwd);
  });

  it('C: an unmatched transcript becomes a session once its folder is linked, read from the start', async () => {
    const engineId = randomUUID();
    const cwd = join(other, 'sub');
    const file = join(xConfig, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${engineId}.jsonl`);
    transcript(file, cwd, engineId, ['first ask', 'second ask']);
    await sync(world.projects.p3);
    expect(await row(file)).toMatchObject({ origin: 'unmatched', session_id: null, cwd });
    await ok('PUT', `/v1/code/projects/${world.projects.p3}/folder-links`, { folder: other });
    await sync(world.projects.p3);
    const found = await row(file);
    expect(found?.origin).toBe('terminal');
    const id = found?.session_id ?? '';
    expect(await session(id)).toEqual({ project_id: world.projects.p3, focus_path: 'sub', area_id: null });
    expect(await turns(id)).toBe(2);
  });

  it('D: a file outside the person’s Claude folders is refused, the same whether or not it exists', async () => {
    const register = (transcriptPath: string) =>
      world.http(world.alice, 'POST', `/v1/code/projects/${world.projects.p1}/claude-transcripts`, {
        engineSessionId: randomUUID(),
        transcriptPath,
        cwd: mono,
      });
    // Another person's own Claude Code transcript, really there and readable.
    const engineId = randomUUID();
    const foreign = join(base, 'someone-else', '.claude', 'projects', 'their-repo', `${engineId}.jsonl`);
    transcript(foreign, mono, engineId, ['their secret ask']);
    const missing = join(base, 'someone-else', '.claude', 'projects', 'their-repo', `${randomUUID()}.jsonl`);
    const walkedOut = join(
      base,
      'plain-claude',
      'projects',
      '..',
      '..',
      'someone-else',
      '.claude',
      'projects',
      'their-repo',
      `${engineId}.jsonl`,
    );
    // A link inside the person's own folder that leads out of it.
    const linkFolder = join(base, 'plain-claude', 'projects', 'sneaky');
    symlinkSync(join(base, 'someone-else', '.claude', 'projects', 'their-repo'), linkFolder);
    const viaLink = join(linkFolder, `${engineId}.jsonl`);
    const answers = await Promise.all([foreign, missing, walkedOut, viaLink].map(register));
    for (const answer of answers) expect(answer.status, answer.raw).toBe(403);
    // No existence oracle: the file that is there and the one that is not get the same answer.
    const said = (raw: string | undefined) => {
      const { error } = JSON.parse(raw ?? '{}') as { error: { code: string; message: string } };
      return { code: error.code, message: error.message };
    };
    expect(said(answers[0]?.raw)).toEqual(said(answers[1]?.raw));
    for (const path of [foreign, missing, viaLink]) expect(await row(path)).toBeUndefined();
    const read = await sql<{ n: number }>`
      select count(*) as n from agent_turns where turn like ${'%their secret ask%'}
    `.execute(world.t.handle.db);
    expect(Number(read.rows[0]?.n)).toBe(0);
  });
});
