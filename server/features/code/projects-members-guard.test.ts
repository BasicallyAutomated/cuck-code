/**
 * The members and projects endpoints of accounts phase 3 never read on the root database handle while their own
 * request holds the writer (the database guard's `stale-read`, server/core/db/connection-guard.ts: such a read misses
 * the request's own uncommitted writes, and the engine logs it as an error). Sharing a project wrote the member and
 * then read the members' names on the system handle: one report per share (ci-a's engine log, 2026-12-04).
 *
 * The harness's database is a SQLite file, so the guard runs here as in the engine; every report is collected. The
 * members' names stay readable whoever shares: a person from another organisation is named in the answer.
 */
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CodeProject, CodeProjectMemberList } from '../../../src/api/contract/index.ts';
import type { GuardKind } from '../../core/db/connection-guard.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { addOrg, addPerson, personHeaders } from '../../test/people.ts';

type Who = 'alice' | 'bob' | 'carol';

describe('the members endpoints and the database guard (accounts phase 3)', () => {
  let t: TestServer;
  let acme: string;
  const people = {} as Record<Who, { readonly id: string; readonly personal: string }>;
  let project: CodeProject;
  const reports: { readonly kind: GuardKind; readonly message: string }[] = [];

  const as =
    (who: Who, account?: string) =>
    (method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> =>
      t.request(method, url, {
        headers: personHeaders(people[who].id, account ?? people[who].personal),
        ...(body === undefined ? {} : { body }),
      });
  const members = () => `/v1/code/projects/${project.id}/members`;
  const ok = async (answer: Promise<LightMyRequestResponse>, status = 200): Promise<LightMyRequestResponse> => {
    const response = await answer;
    expect(response.statusCode, response.body).toBe(status);
    return response;
  };

  beforeAll(async () => {
    t = await testServer();
    const db = t.handle.db;
    acme = await addOrg(db, 'Acme');
    for (const [who, name] of [
      ['alice', 'Alice'],
      ['bob', 'Bob'],
      ['carol', 'Carol'],
    ] as const) {
      const own = await addOrg(db, `${name} (personal)`, true);
      const orgs = [
        { orgId: own, role: 'owner' as const },
        ...(who === 'alice' ? [{ orgId: acme, role: 'owner' as const }] : []),
      ];
      people[who] = { id: await addPerson(db, { name, orgs, admin: who === 'alice' }), personal: own };
    }
    project = (
      await ok(
        as('alice', acme)('POST', '/v1/code/projects', { name: 'Shared', scope: 'org', source: { kind: 'empty' } }),
      )
    ).json<CodeProject>();
    t.handle.reportGuard((error, kind) => reports.push({ kind, message: error.message }));
  });
  beforeEach(() => {
    reports.length = 0;
  });
  afterAll(async () => t.close());

  it('shares by id and by address, naming a person from another organisation, with no report', async () => {
    const byId = await ok(as('alice', acme)('POST', members(), { userId: people.bob.id }));
    expect(byId.json<CodeProjectMemberList>().members.map((member) => member.displayName)).toEqual(['Bob']);
    const byAddress = await ok(as('alice', acme)('POST', members(), { email: `${people.carol.id}@example.com` }));
    expect(byAddress.json<CodeProjectMemberList>().members.map((member) => member.displayName)).toEqual([
      'Bob',
      'Carol',
    ]);
    expect(reports).toEqual([]);
  });

  it('lists, offers and removes members, and lists the projects with their owners, with no report', async () => {
    await ok(as('alice', acme)('GET', members()));
    await ok(as('bob')('GET', members()));
    await ok(as('alice', acme)('GET', `/v1/code/projects/${project.id}/shareable-people`));
    await ok(as('alice', acme)('GET', '/v1/code/projects?limit=50'));
    await ok(as('alice')('GET', '/v1/code/projects?scope=all&limit=50'));
    await ok(as('bob')('GET', '/v1/code/projects?limit=50'));
    await ok(as('alice', acme)('DELETE', `${members()}/${people.carol.id}`), 204);
    await ok(as('bob')('DELETE', `${members()}/${people.bob.id}`), 204);
    expect(reports).toEqual([]);
  });
});
