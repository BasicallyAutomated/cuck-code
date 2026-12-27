/**
 * Areas lane proof (docs/design/DESIGN.md § Shared memory › Areas): a monorepo is ONE project, and each sub-project is
 * an AREA with its own memory scope. On the real local app (SQLite, LOCAL_MODULES, the one person):
 *
 *  A  detection: a pnpm workspace's `apps/*` and `plugins/*` packages arrive as suggestions, a fixture as ignored;
 *     a person confirms `plugins/tabletop` and `apps/server`;
 *  F  a session started with focus `plugins/tabletop` gets the tabletop area's id (derived by the server);
 *  R  that session's per-turn notes and its fixed block hold the tabletop note and the whole-project note, and NEVER
 *     the apps/server note (a sibling area); a session on the whole project reads all three;
 *  E  extraction from a session whose turn edited `plugins/tabletop/src/dice.ts` tags the learned note with the area;
 *     `remember` in a session whose focus a PERSON named defaults to the area; where the server only SUGGESTED the
 *     focus, a note defaults to the area only when its text names a path inside it (else the whole project);
 *  W  a tabletop session that then edits `apps/server/src/index.ts` reads apps/server's notes too: every area the
 *     session worked in counts as its own, not only the focus (review fix 2026-11-21);
 *  C  a plain `claude` (or an engine run) has no session of this app: its memory block is scoped by the folder it
 *     works in (`GET …/claude-context?focusPath=`), so a run in plugins/tabletop gets the tabletop pin and never the
 *     apps/server pin, and a run at the root gets both (review fix 2026-11-21);
 *  P  promotion: "make tabletop its own project" links a project in place (its folder IS the area's folder), moves
 *     ONLY the tabletop notes (re-based to the whole new project), and that project's session recalls them; demoting
 *     moves them back.
 *
 * Integrator checks (cc/areas): F also starts a CLIENT-hosted session on a folder only the client holds (the hub checks
 * its shape, not its presence); P also checks the promoted folder's exact folder link, and that demotion drops it.
 *
 * Negative control: AREAS_MUTANT=siblings (`setAreaSiblingsOff`) drops the sibling exclusion, and R fails (the
 * apps/server note reaches the tabletop session). AREAS_MUTANT=worked (`setAreaWorkedOff`): only the focus counts, and
 * W fails (apps/server stays a sibling after the session edited it). C's: `claudeContextFor` on the unscoped
 * `fixedBlock` (the old 'claude-code' session id) puts the apps/server pin in the tabletop run's block.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runJob, type ExtractorModel } from '@cuckcode/memory';
import type { AgentSession } from '@cuckcode/agent-runtime';
import type {
  CodeFolderLinkList,
  CodeProject,
  CodeSession,
  ProjectArea,
  ProjectAreaList,
  PromoteProjectAreaResult,
  SharedMemory,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { localPrincipal } from '../auth/local.ts';
import { openForCode } from '../code/workspace.ts';
import { sessionFor } from '../sessions/service.ts';
import { sessionsDb } from '../sessions/store.ts';
import { setAreaSiblingsOff, setAreaWorkedOff } from './areas.ts';
import { callerOf } from './engine.ts';
import { engineFor } from './engine-for.ts';
import { loadSource } from './learning/sources.ts';
import { projectIdsFromMembership } from './project-membership.ts';
import { sessionMemoryFor } from './session.ts';

describe('project areas in memory (areas lane proof)', () => {
  let t: TestServer;
  let principal: Principal;
  let project: CodeProject;
  let dir: string;
  let tabletop: ProjectArea;
  let server: ProjectArea;
  const notes: Record<'tabletop' | 'server' | 'whole', SharedMemory> = {} as Record<
    'tabletop' | 'server' | 'whole',
    SharedMemory
  >;

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, body === undefined ? {} : { body });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  }

  const put = async (rel: string, text: string) => {
    const file = join(dir, ...rel.split('/'));
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, text);
  };

  beforeAll(async () => {
    if (process.env['AREAS_MUTANT'] === 'siblings') setAreaSiblingsOff(true);
    if (process.env['AREAS_MUTANT'] === 'worked') setAreaWorkedOff(true);
    t = await testServer();
    principal = await localPrincipal(t.handle.db, t.now());
    project = await call<CodeProject>('POST', '/v1/code/projects', { name: 'Monorepo', source: { kind: 'empty' } });
    dir = (await openForCode(t.handle.db, t.built.services, principal, project.id, 'read')).dir;
    await put('pnpm-workspace.yaml', "packages:\n  - 'apps/*'\n  - 'plugins/*'\n");
    await put('package.json', JSON.stringify({ name: 'monorepo', private: true }));
    await put('apps/server/package.json', JSON.stringify({ name: '@mono/server' }));
    await put('apps/server/src/index.ts', 'export {};\n');
    await put('plugins/tabletop/package.json', JSON.stringify({ name: 'tabletop' }));
    await put('plugins/tabletop/src/dice.ts', 'export {};\n');
    await put('plugins/fixture-broken/package.json', JSON.stringify({ name: 'fixture-broken', private: true }));
  });
  afterAll(async () => {
    setAreaSiblingsOff(false);
    setAreaWorkedOff(false);
    await t.close();
  });

  const startSession = (projectId: string, body: Record<string, unknown> = {}) =>
    call<CodeSession>('POST', `/v1/code/projects/${projectId}/sessions`, { toolHost: 'server', ...body });

  const memoryOf = () => {
    const memory = sessionMemoryFor(t.built.services, principal);
    if (memory === null) throw new Error('this app keeps no memory');
    return memory;
  };

  const recalled = async (session: AgentSession, query = 'dice'): Promise<string> =>
    (await memoryOf().retrieve(session, query, [], new AbortController().signal)) ?? '';

  it('A: detects the workspace packages as suggestions (a fixture ignored), and a person confirms two', async () => {
    const list = await call<ProjectAreaList>('GET', `/v1/code/projects/${project.id}/areas`);
    const byPath = new Map(list.areas.map((area) => [area.path, area]));
    expect([...byPath.keys()].sort()).toEqual(['apps/server', 'plugins/fixture-broken', 'plugins/tabletop']);
    expect(byPath.get('plugins/tabletop')).toMatchObject({ status: 'suggested', kind: 'plugin', source: 'workspace' });
    expect(byPath.get('apps/server')).toMatchObject({ status: 'suggested', kind: 'app', name: '@mono/server' });
    expect(byPath.get('plugins/fixture-broken')?.status).toBe('ignored');
    expect(list.canManage).toBe(true);
    const confirm = (area: ProjectArea | undefined) =>
      call<ProjectArea>('PATCH', `/v1/code/projects/${project.id}/areas/${area?.id ?? ''}`, { status: 'confirmed' });
    tabletop = await confirm(byPath.get('plugins/tabletop'));
    server = await confirm(byPath.get('apps/server'));
    expect(tabletop.status).toBe('confirmed');
    // Detecting again keeps what the person decided.
    const again = await call<ProjectAreaList>('POST', `/v1/code/projects/${project.id}/areas/detect`);
    expect(again.areas.find((area) => area.id === tabletop.id)?.status).toBe('confirmed');
  });

  it('F: a session focused on plugins/tabletop gets the tabletop area from the server', async () => {
    const session = await startSession(project.id, { focusPath: 'plugins/tabletop/src' });
    expect(session).toMatchObject({ focusPath: 'plugins/tabletop/src', areaId: tabletop.id });
    const byArea = await startSession(project.id, { areaId: server.id });
    expect(byArea).toMatchObject({ focusPath: 'apps/server', areaId: server.id });
    const refused = await t.request('POST', `/v1/code/projects/${project.id}/sessions`, {
      body: { toolHost: 'server', focusPath: 'plugins/nowhere' },
    });
    expect(refused.statusCode).toBe(400);
    // Integrator: a client-hosted session's folder lives on the client (a worktree may hold folders the hub lacks),
    // so the hub checks only its shape and still derives the area.
    const onClient = await call<CodeSession>('POST', `/v1/code/projects/${project.id}/sessions`, {
      toolHost: 'client',
      focusPath: 'plugins/tabletop/lane-only',
    });
    expect(onClient).toMatchObject({ focusPath: 'plugins/tabletop/lane-only', areaId: tabletop.id });
  });

  it('R: a tabletop session recalls tabletop + whole-project notes, never apps/server notes', async () => {
    const note = (text: string, area?: string) =>
      call<SharedMemory>('POST', '/v1/memory/items', {
        text,
        kind: 'fact',
        scope: 'project',
        projectId: project.id,
        ...(area === undefined ? {} : { area }),
      });
    notes.tabletop = await note('Tabletop dice rolls use the seeded table RNG', 'plugins/tabletop');
    notes.server = await note('The server dice endpoint batches rolls per request', 'apps/server');
    notes.whole = await note('Every dice change needs a changelog line');
    expect(notes.tabletop.area).toBe('plugins/tabletop');
    await t.runJobs();

    const focused = await sessionFor(
      t.built.services,
      principal,
      (await startSession(project.id, { focusPath: 'plugins/tabletop' })).id,
    );
    const turn = await recalled(focused);
    expect(turn).toContain(notes.tabletop.id);
    expect(turn).toContain(notes.whole.id);
    expect(turn).not.toContain(notes.server.id);

    // The fixed block's project part is the tabletop area's profile: its notes and the whole project's.
    await memoryOf().port.fixedBlock(focused, new AbortController().signal);
    await t.runJobs();
    const block = (await memoryOf().port.fixedBlock(focused, new AbortController().signal)) ?? '';
    expect(block).toContain('seeded table RNG');
    expect(block).toContain('changelog line');
    expect(block).not.toContain('batches rolls');

    // The whole project's session reads every area.
    const whole = await sessionFor(t.built.services, principal, (await startSession(project.id)).id);
    const all = await recalled(whole);
    for (const n of Object.values(notes)) expect(all).toContain(n.id);
  });

  const turnTouching = (sessionId: string, path: string) => {
    const turn = {
      id: randomUUID(),
      sessionId,
      input: 'Fix the dice roll',
      status: 'done',
      steps: [
        { kind: 'model', index: 0, text: 'Fixed the roll.', calls: [] },
        {
          kind: 'tool',
          index: 1,
          call: { id: 'c1', name: 'edit_file', input: { path } },
          outcome: { ok: true, value: null },
          decision: 'read',
          durationMs: 1,
        },
      ],
      startedAt: t.now().getTime(),
    };
    return sessionsDb(t.handle.db)
      .insertInto('agent_turns')
      .values({
        id: turn.id,
        session_id: sessionId,
        user_id: principal.userId,
        status: 'done',
        turn: JSON.stringify(turn),
        started_at: t.now(),
        updated_at: t.now(),
      })
      .execute();
  };

  it('E: a note learned from a tabletop edit is tagged with the area; remember defaults to the focus area', async () => {
    const orgId = principal.org?.id ?? '';
    // A session with NO focus: the area comes from the path its turn touched.
    const session = await startSession(project.id);
    await turnTouching(session.id, 'plugins/tabletop/src/dice.ts');
    const source = { kind: 'session' as const, id: session.id, personId: principal.userId };
    const loaded = await loadSource(t.built.services, orgId, source, null);
    expect(loaded.content.area).toBe('plugins/tabletop');

    const model: ExtractorModel = {
      complete: () =>
        Promise.resolve(
          JSON.stringify([
            {
              text: 'Dice faces are drawn from the sprite sheet in tabletop',
              kind: 'fact',
              scope: 'project',
              confidence: 0.9,
              toolName: null,
              sourceKind: 'person',
            },
          ]),
        ),
    };
    const deps = await engineFor(t.handle.db, orgId, t.built.services, { model, embedder: null });
    const caller = callerOf(principal, await projectIdsFromMembership(principal, t.built.services));
    const outcome = await runJob(
      deps,
      { load: () => Promise.resolve({ content: loaded.content, caller }) },
      { kind: 'extract', source },
    );
    expect(outcome.kind === 'extract' ? outcome.report?.added.map((m) => m.area) : null).toEqual(['plugins/tabletop']);

    // The first finished turn's path suggested the session's focus.
    const agentSession = await sessionFor(t.built.services, principal, session.id);
    await recalled(agentSession);
    const after = await call<CodeSession>('GET', `/v1/code/sessions/${session.id}`);
    expect(after).toMatchObject({ focusPath: 'plugins/tabletop', areaId: tabletop.id });

    // The server only suggested that focus: `remember` with no area named keeps a cross-cutting note on the whole
    // project, and gives the area only to a note that names a path inside it.
    const remember = memoryOf().port.tools.find((tool) => tool.name === 'remember');
    const save = async (sourceId: string, text: string) => {
      const saved = await remember?.execute(
        { caller, sourceId, signal: new AbortController().signal },
        { text, kind: 'fact', scope: 'project', projectId: project.id },
      );
      return saved?.ok ? (saved.value as { area: string | null }).area : saved;
    };
    expect(await save(session.id, 'Every package builds with the same tsconfig base')).toBeNull();
    expect(await save(session.id, 'plugins/tabletop/src/dice.ts animates each roll for 400 ms')).toBe(
      'plugins/tabletop',
    );
    // A focus a person named: the note takes its area without naming a path.
    const named = await startSession(project.id, { focusPath: 'plugins/tabletop' });
    expect(await save(named.id, 'Tabletop dice animate for 400 ms')).toBe('plugins/tabletop');
  });

  it('W: an area the session worked in counts as its own, not only the focus', async () => {
    const session = await startSession(project.id, { focusPath: 'plugins/tabletop' });
    const agentSession = await sessionFor(t.built.services, principal, session.id);
    expect(await recalled(agentSession)).not.toContain(notes.server.id);
    await turnTouching(session.id, 'apps/server/src/index.ts');
    const after = await recalled(agentSession);
    expect(after).toContain(notes.server.id);
    expect(after).toContain(notes.tabletop.id);
  });

  it('C: a plain claude run’s memory block is scoped by the folder it works in', async () => {
    const pin = (text: string, area: string) =>
      call<SharedMemory>('POST', '/v1/memory/items', {
        text,
        kind: 'fact',
        scope: 'project',
        projectId: project.id,
        area,
        pinned: true,
      });
    await pin('Tabletop pin: roll with the seeded table', 'plugins/tabletop');
    await pin('Server pin: batch every endpoint call', 'apps/server');
    await t.runJobs();
    const context = async (focusPath?: string) =>
      (
        await call<{ context: string | null }>(
          'GET',
          `/v1/code/projects/${project.id}/claude-context${focusPath === undefined ? '' : `?focusPath=${encodeURIComponent(focusPath)}`}`,
        )
      ).context ?? '';
    const inTabletop = await context('plugins/tabletop/src');
    expect(inTabletop).toContain('Tabletop pin');
    expect(inTabletop).not.toContain('Server pin');
    const atRoot = await context();
    expect(atRoot).toContain('Tabletop pin');
    expect(atRoot).toContain('Server pin');
  });

  it('P: promotion moves only the tabletop notes to a project linked in place, whose session recalls them', async () => {
    const result = await call<PromoteProjectAreaResult>(
      'POST',
      `/v1/code/projects/${project.id}/areas/${tabletop.id}/promote`,
      {},
    );
    expect(result.area.promotedProjectId).toBe(result.project.id);
    // Seeded tabletop note, the learned one, the two remembered in the area and C's pin moved; the server,
    // whole-project and cross-cutting notes stayed.
    expect(result.movedMemories).toBe(5);
    const promotedDir = (await openForCode(t.handle.db, t.built.services, principal, result.project.id, 'read')).dir;
    expect(realpathSync(promotedDir)).toBe(realpathSync(join(dir, 'plugins', 'tabletop')));

    // Integrator: the area's folder is linked to the promoted project exactly, so `cuck` and Claude Code started inside
    // it land there rather than on the parent's nearer link.
    const tabletopFolder = realpathSync(join(dir, 'plugins', 'tabletop'));
    const links = await call<CodeFolderLinkList>('GET', '/v1/code/folder-links');
    expect(links.links).toContainEqual(
      expect.objectContaining({ projectId: result.project.id, folder: tabletopFolder }),
    );

    const moved = await call<{ memory: SharedMemory }>('GET', `/v1/memory/items/${notes.tabletop.id}`);
    expect(moved.memory).toMatchObject({ anchor: { kind: 'project', id: result.project.id }, area: null });

    const promotedSession = await sessionFor(t.built.services, principal, (await startSession(result.project.id)).id);
    const there = await recalled(promotedSession);
    expect(there).toContain(notes.tabletop.id);
    expect(there).not.toContain(notes.server.id);
    expect(there).not.toContain(notes.whole.id);

    // The parent's whole-project session no longer reads the tabletop note.
    const parent = await sessionFor(t.built.services, principal, (await startSession(project.id)).id);
    const left = await recalled(parent);
    expect(left).not.toContain(notes.tabletop.id);
    expect(left).toContain(notes.server.id);

    // Demote: the notes come back to the area.
    const back = await call<{ area: ProjectArea; movedMemories: number }>(
      'POST',
      `/v1/code/projects/${project.id}/areas/${tabletop.id}/demote`,
    );
    expect(back).toMatchObject({ movedMemories: 5, area: { promotedProjectId: null } });
    const after = await call<CodeFolderLinkList>('GET', '/v1/code/folder-links');
    expect(after.links.some((link) => link.folder === tabletopFolder)).toBe(false);
    const returned = await recalled(
      await sessionFor(t.built.services, principal, (await startSession(project.id, { areaId: tabletop.id })).id),
    );
    expect(returned).toContain(notes.tabletop.id);
    expect(returned).not.toContain(notes.server.id);
  });
});
