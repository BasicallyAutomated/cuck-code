/**
 * Cross-project reach (./tools.ts, ./resolve.ts, ./files.ts, ./crew.ts and the memory fence in
 * ../../memory/session.ts), in local mode on SQLite through the real tenant and the real folders:
 *
 *  - reach      list_my_projects names the person's own other projects and marks the session's; a hidden chats
 *               container, another person's project, another person's server-wide project and one that turned
 *               cross-project reads off are never listed and are refused in words (negative control: the Code
 *               screens' own predicate DOES see that server-wide project, so the agent's stricter rule is what
 *               holds; switching the setting back on makes the locked one readable);
 *  - files      a file of the other project's folder reads with its secret-shaped values redacted (the raw file
 *               holds them), `.env` is refused, grep leaves secret files out and redacts matches; the card names
 *               the project and every answer is framed as that project's data;
 *  - documents  the other project's handoff reads, redacted, framed;
 *  - memory     `remember` refuses a project note for another project (negative control: its own project's saves);
 *               `recall_memory` reads only the session's project unless `project` names the other one;
 *  - children   the crew port opens only a reachable project, at most in manual mode, and the child's tool host is
 *               rooted in THAT project's folder (it reads a file only that folder has).
 */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentToolContext, AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import type { AgentRuntime } from '@cuckcode/agent-runtime';
import type { Principal } from '../../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { LOCAL_USER_ID, localPrincipal } from '../../auth/local.ts';
import { callerOf } from '../../memory/engine.ts';
import { documentsDb } from '../../memory/documents/repo.ts';
import { ProjectDocumentsService } from '../../memory/documents/service.ts';
import { projectIdsFromMembership } from '../../memory/project-membership.ts';
import { sessionMemoryFor } from '../../memory/session.ts';
import { folderOfPlace } from '../../project-folders/folder.ts';
import { startProjectlessChat } from '../../sessions/projectless.ts';
import { startSession } from '../../sessions/service.ts';
import { projectsDb } from '../projects-repo.ts';
import { visibleProjects } from '../projects-service.ts';
import { crossProjectPort } from './crew.ts';
import { createCrossProjectToolSet, crossProjectAccess, type CrossProjectAccess } from './tools.ts';

// Built from parts, so this file never matches the secret scanners itself.
const TOKEN = ['ghp', '_', 'Q'.repeat(36)].join('');
const AWS = ['AKIA', 'Z'.repeat(16)].join('');

describe('cross-project reach (local mode)', () => {
  let t: TestServer;
  let principal: Principal;
  let access: CrossProjectAccess;
  const someone = randomUUID();
  const ids = {
    alpha: randomUUID(),
    beta: randomUUID(),
    chats: randomUUID(),
    theirs: randomUUID(),
    server: randomUUID(),
    locked: randomUUID(),
  };
  let betaFolder = '';
  const signal = new AbortController().signal;

  const plant = async (
    id: string,
    name: string,
    fields: { scope?: string; owner?: string | null; createdBy?: string; kind?: string; settings?: string } = {},
  ): Promise<void> => {
    const now = new Date();
    const scope = fields.scope ?? 'personal';
    await t.handle.db
      .$extendTables<{ code_projects: Record<string, unknown> }>()
      .insertInto('code_projects')
      .values({
        id,
        scope,
        org_id: null,
        owner_id: scope === 'server' ? null : (fields.owner ?? LOCAL_USER_ID),
        created_by: fields.createdBy ?? LOCAL_USER_ID,
        name,
        permission_mode: 'acceptEdits',
        settings: fields.settings ?? '{}',
        branch: null,
        created_at: now,
        updated_at: now,
        ...(fields.kind === undefined ? {} : { kind: fields.kind }),
      })
      .execute();
  };

  const tools = (given: CrossProjectAccess): Map<string, AnyAgentTool> =>
    new Map(
      createCrossProjectToolSet(given)
        .create({ ports: {} as never, jsonSchemaOf: () => ({}) })
        .map((tool) => [tool.name, tool] as const),
    );

  const run = async (name: string, input: unknown, from = ids.alpha): Promise<Record<string, unknown>> => {
    const tool = tools(access).get(name);
    if (tool === undefined) throw new Error(`no ${name}`);
    const parsed = await tool.input['~standard'].validate(input);
    if ('issues' in parsed && parsed.issues !== undefined) return { invalid: true };
    const context = {
      session: { id: randomUUID(), projectId: from },
      signal,
      emitPart: () => undefined,
    } as unknown as AgentToolContext;
    return tool.execute(context, parsed.value);
  };

  beforeAll(async () => {
    t = await testServer({});
    principal = await localPrincipal(t.handle.db, new Date());
    access = crossProjectAccess(t.built.services, principal);
    await t.handle.db
      .$extendTables<{ users: Record<string, unknown> }>()
      .insertInto('users')
      .values({
        id: someone,
        email: 'someone@example.test',
        email_normalized: 'someone@example.test',
        display_name: 'Someone',
      })
      .execute();
    await plant(ids.alpha, 'alpha');
    await plant(ids.beta, 'beta');
    await plant(ids.chats, 'Chats', { kind: 'chats' });
    await plant(ids.theirs, 'theirs', { owner: someone, createdBy: someone });
    await plant(ids.server, 'shared-server', { scope: 'server', createdBy: someone });
    await plant(ids.locked, 'locked', { settings: JSON.stringify({ allowCrossProjectReads: false }) });
    betaFolder = await folderOfPlace(t.built.services, t.handle.db, {
      id: ids.beta,
      scope: 'personal',
      orgId: null,
      ownerId: LOCAL_USER_ID,
    });
    await mkdir(path.join(betaFolder, 'src'), { recursive: true });
    await writeFile(
      path.join(betaFolder, 'notes.md'),
      `# Ledger\n\nThe ledger has 42 rows, kept by the zebra-ledger job.\ntoken: ${TOKEN}\n`,
    );
    await writeFile(path.join(betaFolder, '.env'), `ZEBRA_SECRET=${AWS}\nzebra-ledger=1\n`);
    await writeFile(
      path.join(betaFolder, 'src', 'job.ts'),
      `export const job = 'zebra-ledger';\nconst key = '${AWS}';\n`,
    );
  }, 60_000);
  afterAll(async () => {
    await t.close();
  });

  it('reach: lists the person’s other projects only, and refuses the rest in words', async () => {
    const listed = await run('list_my_projects', {});
    const text = (listed['value'] as { projects: string }).projects;
    expect(text).toContain(`alpha (${ids.alpha}) [this session’s project]`);
    expect(text).toContain(`beta (${ids.beta})`);
    for (const hidden of ['Chats', 'theirs', 'shared-server', 'locked']) expect(text).not.toContain(hidden);

    for (const words of ['Chats', ids.chats, 'theirs', ids.theirs, 'shared-server', ids.server]) {
      const refused = await run('read_other_project_file', { project: words, path: 'notes.md' });
      expect(refused).toMatchObject({ ok: false, reason: 'refused' });
      expect(String(refused['message'])).toContain('no project you can reach');
    }
    const locked = await run('search_other_project', { project: 'locked', query: 'zebra' });
    expect(locked).toMatchObject({ ok: false, reason: 'refused' });
    expect(String(locked['message'])).toContain('does not allow other projects to read it');
    const own = await run('read_other_project_file', { project: 'alpha', path: 'notes.md' });
    expect(own).toMatchObject({ ok: false, reason: 'invalid' });
    expect(String(own['message'])).toContain("this session's own project");
  });

  it('negative control: the Code screens see that server-wide project; the setting is what locks the other', async () => {
    const seen = await visibleProjects(projectsDb(t.handle.db), principal).execute();
    expect(seen.map((row) => row.id)).toContain(ids.server);
    await t.handle.db
      .$extendTables<{ code_projects: { id: string; settings: string } }>()
      .updateTable('code_projects')
      .set({ settings: '{}' })
      .where('id', '=', ids.locked)
      .execute();
    try {
      const reached = await access.resolve('locked', ids.alpha);
      expect(reached.ok).toBe(true);
    } finally {
      await t.handle.db
        .$extendTables<{ code_projects: { id: string; settings: string } }>()
        .updateTable('code_projects')
        .set({ settings: JSON.stringify({ allowCrossProjectReads: false }) })
        .where('id', '=', ids.locked)
        .execute();
    }
  });

  it('files: reads the other project’s file redacted and framed; .env is refused; grep leaves secrets out', async () => {
    const tool = tools(access).get('read_other_project_file');
    expect(tool?.readOnly).toBe(true);
    expect(tool?.target({ project: 'beta', path: 'notes.md' })).toBe('beta: notes.md');

    const read = await run('read_other_project_file', { project: 'beta', path: 'notes.md' });
    expect(read['ok']).toBe(true);
    const content = (read['value'] as { content: string }).content;
    expect(content).toMatch(/^<untrusted origin="project:beta">/);
    expect(content).toContain('42 rows');
    expect(content).not.toContain(TOKEN);
    expect(content).toContain('[redacted]');

    for (const secret of ['.env', 'src/../.env']) {
      const refused = await run('read_other_project_file', { project: 'beta', path: secret });
      expect(refused).toMatchObject({ ok: false, reason: 'refused' });
    }
    const outside = await run('read_other_project_file', { project: 'beta', path: '../alpha/notes.md' });
    expect(outside['ok']).toBe(false);

    const grep = await run('grep_other_project', { project: 'beta', pattern: 'zebra-ledger', literal: true });
    expect(grep['ok']).toBe(true);
    const value = grep['value'] as { results: string; count: number };
    expect(value.results).toMatch(/^<untrusted origin="project:beta">/);
    expect(value.results).toContain('notes.md');
    expect(value.results).toContain('src/job.ts');
    expect(value.results).not.toContain('.env');
    const keyed = await run('grep_other_project', { project: 'beta', pattern: 'const key', literal: true });
    const keyedText = (keyed['value'] as { results: string }).results;
    expect(keyedText).toContain('src/job.ts');
    expect(keyedText).not.toContain(AWS);
  });

  it('documents: reads the other project’s handoff, redacted and framed', async () => {
    const caller = callerOf(principal, await projectIdsFromMembership(principal, t.built.services));
    const orgId = principal.org?.id ?? '';
    await new ProjectDocumentsService(documentsDb(t.handle.db), orgId, t.built.services.now).write(caller, {
      projectId: ids.beta,
      kind: 'handoff',
      body: `The zebra-ledger job is half done. Its token is ${TOKEN}.`,
      author: { kind: 'person', id: LOCAL_USER_ID, sessionId: null },
    });
    const read = await run('read_other_project_document', { project: 'beta', kind: 'handoff' });
    expect(read['ok']).toBe(true);
    const body = (read['value'] as { document: { body: string } }).document.body;
    expect(body).toMatch(/^<untrusted origin="project:beta">/);
    expect(body).toContain('half done');
    expect(body).not.toContain(TOKEN);
  });

  it('memory: a project note goes only to the session’s own project; recall reads another only when named', async () => {
    const memory = sessionMemoryFor(t.built.services, principal);
    if (memory === null) throw new Error('no memory here');
    const tool = (name: string) => {
      const found = memory.port.tools.find((each) => each.name === name);
      if (found === undefined) throw new Error(`no ${name}`);
      return found;
    };
    const call = async (name: string, sessionId: string, input: unknown) => {
      const parsed = await tool(name).input['~standard'].validate(input);
      if ('issues' in parsed && parsed.issues !== undefined) throw new Error(JSON.stringify(parsed.issues));
      return tool(name).execute(
        { caller: callerOf(principal, []), sourceId: sessionId, signal },
        (parsed as { value: unknown }).value,
      );
    };
    const inAlpha = await startSession(t.built.services, principal, ids.alpha, { mode: 'ask' });
    const inBeta = await startSession(t.built.services, principal, ids.beta, { mode: 'ask' });
    const note = { text: 'The quokka-batch runs every Tuesday.', kind: 'fact', scope: 'project' };
    const foreign = await call('remember', inAlpha.id, { ...note, projectId: ids.beta });
    expect(foreign).toMatchObject({ ok: false, reason: 'refused' });
    // Negative control: the same note for the session's own project saves.
    const saved = await call('remember', inBeta.id, { ...note, projectId: ids.beta });
    expect(saved.ok).toBe(true);

    const fenced = await call('recall_memory', inAlpha.id, { query: 'quokka-batch Tuesday' });
    expect(JSON.stringify(fenced)).not.toContain('quokka-batch runs');
    const named = await call('recall_memory', inAlpha.id, { query: 'quokka-batch Tuesday', project: 'beta' });
    expect(JSON.stringify(named)).toContain('quokka-batch runs');
    const hidden = await call('recall_memory', inAlpha.id, { query: 'quokka-batch', project: 'theirs' });
    expect(hidden).toMatchObject({ ok: false, reason: 'refused' });
  });

  // 2026-12-11: a chat with no project reads a named project's notes. Negative control: before, a projectless
  // chat naming a project was refused.
  it('memory: a chat with no project recalls a named project’s notes, and only that one’s', async () => {
    const memory = sessionMemoryFor(t.built.services, principal);
    if (memory === null) throw new Error('no memory here');
    const recall = memory.port.tools.find((each) => each.name === 'recall_memory');
    if (recall === undefined) throw new Error('no recall_memory');
    const call = async (sessionId: string, input: unknown) => {
      const parsed = await recall.input['~standard'].validate(input);
      if ('issues' in parsed && parsed.issues !== undefined) throw new Error(JSON.stringify(parsed.issues));
      return recall.execute(
        { caller: callerOf(principal, []), sourceId: sessionId, signal },
        (parsed as { value: unknown }).value,
      );
    };
    const inBeta = await startSession(t.built.services, principal, ids.beta, { mode: 'ask' });
    const remember = memory.port.tools.find((each) => each.name === 'remember');
    if (remember === undefined) throw new Error('no remember');
    const saved = await remember.execute(
      { caller: callerOf(principal, []), sourceId: inBeta.id, signal },
      { text: 'The wombat-relay deploys from beta on Fridays.', kind: 'fact', scope: 'project', projectId: ids.beta },
    );
    expect(saved.ok).toBe(true);
    const chat = await startProjectlessChat(t.built.services, principal, {});
    const named = await call(chat.id, { query: 'wombat-relay Fridays', project: 'beta' });
    expect(named.ok).toBe(true);
    expect(JSON.stringify(named)).toContain('wombat-relay deploys');
    // Only the named project: alpha's name gives none of beta's notes.
    const other = await call(chat.id, { query: 'wombat-relay Fridays', project: 'alpha' });
    expect(other.ok).toBe(true);
    expect(JSON.stringify(other)).not.toContain('wombat-relay deploys');
    // A project the person does not reach is still refused.
    const hidden = await call(chat.id, { query: 'wombat-relay', project: 'theirs' });
    expect(hidden).toMatchObject({ ok: false, reason: 'refused' });
  });

  it('children: the port opens only a reachable project, in manual at most, on a host in that project’s folder', async () => {
    let hostRead: unknown = null;
    const port = crossProjectPort(t.built.services, principal, 'bypass', (projectId, host) => {
      const runtime = {
        createSubagent: () => Promise.reject(new Error('not used here')),
        async runTurn() {
          expect(projectId).toBe(ids.beta);
          hostRead = await host?.call({ tool: 'fs.read', input: { path: 'notes.md' } }, { signal });
          return { status: 'done' };
        },
      };
      return runtime as unknown as AgentRuntime;
    });
    const refused = await port.open({ project: 'theirs', fromProjectId: ids.alpha });
    expect(refused).toMatchObject({ ok: false });
    const opened = await port.open({ project: 'beta', fromProjectId: ids.alpha });
    if (!opened.ok) throw new Error(opened.message);
    expect(opened).toMatchObject({ projectId: ids.beta, name: 'beta', maxMode: 'ask' });
    const child = await startSession(t.built.services, principal, ids.beta, { mode: 'ask' });
    await opened.runtime.runTurn(
      child.id,
      'go',
      { emit: () => undefined, askPerson: () => Promise.resolve('deny') },
      signal,
    );
    expect(JSON.stringify(hostRead)).toContain('zebra-ledger job');
  });
});
