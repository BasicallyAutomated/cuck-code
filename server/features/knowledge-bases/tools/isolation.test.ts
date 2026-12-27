/**
 * The system-aware tools answer from THEIR project's index only, and a big project does not crowd out what was asked
 * (review findings on A5.39). Two indexed projects of one organisation share symbol, path and system names, and a
 * third organisation's project is planted too; every tool is read through the real host access:
 *
 *  - isolation  each of the six tools answers from the session's project only (mutant: drop find_definition's base
 *               filter; another org's project is refused);
 *  - scope      600 modules each export `handle`; `find_definition {handle, systems:[target]}` finds the target's own,
 *               the 601st (mutant: filter the scope after the query's limit, as before);
 *  - fuzzy      another project's 2,100 `zorbleWidgetN` names do not hide this project's `myZorbleWidgetMaker`
 *               (mutant: take the trigram rowids with a limit before the base filter, as before);
 *  - ambiguous  `symbol_neighbors {handle}` asks which one instead of answering for the first.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentToolContext, AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import { testServer, type TestServer } from '../../../test/harness.ts';
import { writeFixtureIndex } from '../../../test/knowledge-index-fixture.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID, localPrincipal } from '../../auth/local.ts';
import { runTagSystems, type TagSources } from '../systems/jobs.ts';
import { createKnowledgeToolSet, type KnowledgeSearchAccess } from '../tool.ts';
import { knowledgeIndexAccess } from './access.ts';

const HANDLERS = 600;

function projectFiles(tag: string, extra: Record<string, string>): Record<string, string> {
  return {
    [`apps/server/src/modules/launchsite/router.ts`]: `import { ${tag}Ledger } from '../buildbooks/ledger.ts';\nexport function createProject() {\n  ${tag}Ledger();\n}\n`,
    [`apps/server/src/modules/launchsite/phase.ts`]: `export function ${tag}Phase() {}\n`,
    [`apps/server/src/modules/launchsite/budget.ts`]: 'export function budget() {}\n',
    [`apps/server/src/modules/buildbooks/ledger.ts`]: `export function ${tag}Ledger() {}\n`,
    [`apps/server/src/modules/buildbooks/ap.ts`]: 'export function ap() {}\n',
    [`apps/server/src/modules/buildbooks/service.ts`]: 'export function service() {}\n',
    ...extra,
  };
}

const sourcesOf = (files: Record<string, string>): TagSources => ({
  readFile: (path) => Promise.resolve(files[path] ?? null),
  commits: () => Promise.resolve([]),
});

describe('the knowledge tools keep to their project and are not crowded out', () => {
  let t: TestServer;
  let tools: readonly AnyAgentTool[];
  const projectP = randomUUID();
  const projectQ = randomUUID();
  const projectElsewhere = randomUUID();
  const elsewhereOrg = randomUUID();

  const plantProject = async (id: string, name: string, orgId: string) => {
    const now = new Date();
    await t.handle.db
      .$extendTables<{ code_projects: Record<string, unknown> }>()
      .insertInto('code_projects')
      .values({
        id,
        scope: 'org',
        org_id: orgId,
        owner_id: null,
        created_by: LOCAL_USER_ID,
        name,
        permission_mode: 'ask',
        settings: '{}',
        branch: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
  };
  const index = async (projectId: string, orgId: string, files: Record<string, string>) => {
    const baseId = await writeFixtureIndex(t.handle.db, { orgId, projectId, name: `index ${projectId}`, files });
    await runTagSystems(t.built.services, baseId, { sources: sourcesOf(files) });
    return baseId;
  };
  const run = async (name: string, input: unknown, projectId: string) => {
    const tool = tools.find((value) => value.name === name);
    if (tool === undefined) throw new Error(`no tool ${name}`);
    const parsed = await tool.input['~standard'].validate(input);
    if ('issues' in parsed && parsed.issues !== undefined) throw new Error(`invalid input for ${name}`);
    const context = {
      session: { id: 'no-session', projectId },
      signal: new AbortController().signal,
    } as unknown as AgentToolContext;
    return (await tool.execute(context, parsed.value)) as
      { ok: true; value: { result: string } } | { ok: false; reason: string; message: string };
  };
  const text = async (name: string, input: unknown, projectId = projectP) => {
    const answer = await run(name, input, projectId);
    if (!answer.ok) throw new Error(`${name}: ${JSON.stringify(answer)}`);
    return answer.value.result;
  };

  beforeAll(async () => {
    t = await testServer();
    await t.handle.db
      .$extendTables<{ orgs: { id: string; name: string } }>()
      .insertInto('orgs')
      .values({ id: elsewhereOrg, name: 'Elsewhere' })
      .execute();
    await plantProject(projectP, 'P', LOCAL_ORG_ID);
    await plantProject(projectQ, 'Q', LOCAL_ORG_ID);
    await plantProject(projectElsewhere, 'Elsewhere', elsewhereOrg);
    // Q first (its rows come first in every table), with the same names as P and 2,100 near names.
    const zorble = Array.from({ length: 2_100 }, (_, i) => `export function zorbleWidget${String(i)}() {}`).join('\n');
    await index(
      projectQ,
      LOCAL_ORG_ID,
      projectFiles('q', {
        'apps/server/src/modules/media/zorble.ts': `${zorble}\n`,
        'apps/server/src/modules/media/player.ts': 'export function onlyInQ() {}\n',
        'apps/server/src/modules/media/library.ts': 'export function library() {}\n',
      }),
    );
    await index(projectElsewhere, elsewhereOrg, projectFiles('elsewhere', {}));
    const handlers: Record<string, string> = {};
    for (let i = 0; i < HANDLERS; i += 1) {
      const name = `m${String(i).padStart(3, '0')}`;
      handlers[`apps/server/src/modules/${name}/handler.ts`] = 'export function handle() {}\n';
    }
    await index(
      projectP,
      LOCAL_ORG_ID,
      projectFiles('p', {
        ...handlers,
        'apps/server/src/modules/zz-target/handler.ts':
          'export function handle() {}\nexport function targetOnlyThing() {}\n',
        'apps/server/src/modules/zz-target/caller.ts':
          "import { handle } from './handler.ts';\nexport function callsTarget() {\n  handle();\n}\n",
        'apps/server/src/modules/zz-target/more.ts': 'export function more() {}\n',
        'apps/server/src/modules/launchsite/maker.ts': 'export function myZorbleWidgetMaker() {}\n',
      }),
    );
    const stub: KnowledgeSearchAccess = () => Promise.resolve({ ok: true, searched: [], hits: [], truncated: false });
    tools = createKnowledgeToolSet(
      stub,
      knowledgeIndexAccess(t.built.services, await localPrincipal(t.handle.db, new Date())),
    ).create({ ports: {} as never, jsonSchemaOf: () => ({}) });
  }, 240_000);
  afterAll(async () => {
    await t.close();
  });

  it('isolation: every tool answers from the session’s project only', async () => {
    const own = await text('find_definition', { name: 'pLedger' });
    expect(own).toContain('function pLedger');
    for (const name of ['qLedger', 'onlyInQ', 'elsewhereLedger'])
      expect(await text('find_definition', { name }), name).toContain(`No symbol named \`${name}\``);
    expect(await text('find_definition', { name: 'Ledger' })).not.toMatch(/qLedger|elsewhereLedger/);
    const neighbors = await text('symbol_neighbors', { symbol: 'createProject', direction: 'out' });
    expect(neighbors).toContain('→ calls function pLedger');
    expect(neighbors).not.toContain('qLedger');
    // P has no media module: Q's (of the same organisation) never shows.
    const systems = await text('list_systems', {});
    expect(systems).toContain('launchsite');
    expect(systems).not.toMatch(/\bmedia\b/);
    expect(await text('what_touches', { target: 'apps/server/src/modules/media/player.ts' })).toContain(
      'is not a system, a file or a qualified symbol',
    );
    expect(await text('what_touches', { target: 'buildbooks' })).not.toContain('qLedger');
    expect(await text('system_overview', { system: 'buildbooks' })).not.toMatch(/qLedger|elsewhere/);
    // Another organisation's project is refused, never answered.
    expect(await run('find_definition', { name: 'elsewhereLedger' }, projectElsewhere)).toMatchObject({
      ok: false,
      reason: 'refused',
    });
  });

  it('scope: the 601st `handle`, the scoped system’s own, is found', async () => {
    const scoped = await text('find_definition', { name: 'handle', systems: ['zz-target'] });
    expect(scoped).toContain('apps/server/src/modules/zz-target/handler.ts');
    expect(scoped).toContain('1 of 1 (exact match)');
    // The unscoped count is the real total, not a limit.
    expect(await text('find_definition', { name: 'handle', limit: 3 })).toContain(`3 of ${String(HANDLERS + 1)}`);
    // Control: a name only the target holds.
    expect(await text('find_definition', { name: 'targetOnlyThing', systems: ['zz-target'] })).toContain(
      'function targetOnlyThing',
    );
  });

  it('fuzzy: another project’s near names do not hide this project’s match', async () => {
    expect(await text('find_definition', { name: 'orbleWidget' })).toContain('function myZorbleWidgetMaker');
    expect(await text('find_definition', { name: 'WidgetMaker' })).toContain('function myZorbleWidgetMaker');
  });

  it('ambiguous: symbol_neighbors asks which `handle`, and a path#name answers', async () => {
    const asked = await text('symbol_neighbors', { symbol: 'handle' });
    expect(asked).toContain('`handle` names more than 20 symbols');
    expect(asked).toContain('#handle (function)');
    const exact = await text('symbol_neighbors', {
      symbol: 'apps/server/src/modules/zz-target/handler.ts#handle',
      direction: 'in',
    });
    expect(exact).toContain('← calls function callsTarget');
  });
});
