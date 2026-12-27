/**
 * Secrets by reference in LOCAL mode (SQLite, the app's one person, L.7): a project's secrets and the organisation's
 * through the real routes, sealed under the app secret's `project-secrets` key, resolved by NAME at the exec seam
 * (./resolver.ts), and never answered by any route. The rights matrix across people and the sandbox proof are server
 * mode's (./verify-project-secrets.test.ts).
 */
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CodeProject, ProjectSecret, ProjectSecretList } from '../../../src/api/contract/index.ts';
import { open } from '../../core/secrets/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, localPrincipal } from '../auth/local.ts';
import { aadOf, secretsKey } from './key.ts';
import { secretsDb } from './repo.ts';
import { secretEnvFor } from './resolver.ts';

const TOKEN = randomBytes(24).toString('hex');
const VALUE = `sk-local-${randomBytes(16).toString('hex')}`;
const ORG_VALUE = `org-local-${randomBytes(16).toString('hex')}`;

describe('project secrets (local mode, sqlite)', () => {
  let t: TestServer;
  let project: CodeProject;
  const bodies: string[] = [];

  const call = async (method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    bodies.push(response.body);
    return response;
  };

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const made = await call('POST', '/v1/code/projects', { name: 'Secrets', source: { kind: 'empty' } });
    expect(made.statusCode, made.body).toBe(200);
    project = made.json<CodeProject>();
  });
  afterAll(async () => t.close());

  it('stores a project secret and answers its name and metadata only', async () => {
    const put = await call('PUT', `/v1/code/projects/${project.id}/secrets/API_TOKEN`, {
      value: VALUE,
      description: 'The vendor key',
    });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.json<ProjectSecret>()).toMatchObject({
      name: 'API_TOKEN',
      scope: 'project',
      description: 'The vendor key',
    });
    const list = (await call('GET', `/v1/code/projects/${project.id}/secrets`)).json<ProjectSecretList>();
    expect(list.canManage).toBe(true);
    expect(list.items.map((item) => item.name)).toEqual(['API_TOKEN']);
    // Replacing it is one upsert (the partial unique index on SQLite too).
    expect((await call('PUT', `/v1/code/projects/${project.id}/secrets/API_TOKEN`, { value: VALUE })).statusCode).toBe(
      200,
    );
    expect((await call('GET', `/v1/code/projects/${project.id}/secrets`)).json<ProjectSecretList>().items).toHaveLength(
      1,
    );
    // A bad name is refused by the service (the pattern check is the old hosted database's in the table).
    expect((await call('PUT', `/v1/code/projects/${project.id}/secrets/CC_X`, { value: 'x' })).statusCode).toBe(400);
    expect((await call('PUT', `/v1/code/projects/${project.id}/secrets/1BAD`, { value: 'x' })).statusCode).toBe(400);
  });

  it('keeps an organisation secret beside it, which the project (in the one organisation) inherits', async () => {
    const put = await call('PUT', '/v1/code/org-secrets/SHARED', { value: ORG_VALUE });
    expect(put.statusCode, put.body).toBe(200);
    const org = (await call('GET', '/v1/code/org-secrets')).json<ProjectSecretList>();
    expect(org.items.map((item) => item.name)).toEqual(['SHARED']);
    const listed = (await call('GET', `/v1/code/projects/${project.id}/secrets`)).json<ProjectSecretList>();
    expect(listed.items.map((item) => [item.name, item.scope, item.overridden])).toEqual([
      ['API_TOKEN', 'project', false],
      ['SHARED', 'org', false],
    ]);
  });

  it('holds ciphertext that opens under the app secret’s key and the row’s place only', async () => {
    const rows = await secretsDb(t.handle.db)
      .selectFrom('project_secrets')
      .select(['scope', 'name', 'sealed'])
      .execute();
    expect(rows).toHaveLength(2);
    const key = secretsKey(t.built.services);
    for (const row of rows) {
      expect(row.sealed).not.toContain(row.scope === 'project' ? VALUE : ORG_VALUE);
      const owner = row.scope === 'project' ? project.id : LOCAL_ORG_ID;
      expect(open(key, aadOf(row.scope, owner, row.name), row.sealed)).toBe(
        row.scope === 'project' ? VALUE : ORG_VALUE,
      );
      // Moved onto another place, it does not open.
      expect(() => open(key, aadOf(row.scope, 'elsewhere', row.name), row.sealed)).toThrow();
    }
  });

  it('resolves by name at the exec seam, and stamps the use', async () => {
    const principal = await localPrincipal(t.handle.db, t.now());
    const source = secretEnvFor(t.built.services, principal, project.id);
    expect(await source.names()).toEqual(['API_TOKEN', 'SHARED']);
    const values = await source.resolve();
    expect(values.get('API_TOKEN')?.reveal()).toBe(VALUE);
    expect(values.get('SHARED')?.reveal()).toBe(ORG_VALUE);
    const listed = (await call('GET', `/v1/code/projects/${project.id}/secrets`)).json<ProjectSecretList>();
    expect(listed.items[0]?.lastUsedAt).not.toBeNull();
  });

  it('removes a secret, and no answer ever carried a value', async () => {
    expect((await call('DELETE', `/v1/code/projects/${project.id}/secrets/API_TOKEN`)).statusCode).toBe(200);
    expect(
      (await call('GET', `/v1/code/projects/${project.id}/secrets`)).json<ProjectSecretList>().items.map((i) => i.name),
    ).toEqual(['SHARED']);
    expect((await call('DELETE', '/v1/code/org-secrets/SHARED')).statusCode).toBe(200);
    expect((await call('GET', `/v1/code/projects/${project.id}/secrets`)).json<ProjectSecretList>().items).toEqual([]);
    const all = bodies.join('\n');
    for (const value of [VALUE, ORG_VALUE]) {
      expect(all).not.toContain(value);
      expect(all).not.toContain(Buffer.from(value).toString('base64'));
    }
  });
});
