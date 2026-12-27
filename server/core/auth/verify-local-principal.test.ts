/**
 * L.12's proof (the core untangle), changed for accounts phase 2 (owner approved 2026-12-02), on SQLite:
 *
 *  1. Only the LAN page's forwarder names a person: every kept route resolves the person its `x-cuck-signed-in` names
 *     WITH this process's mark (in their own organisation, with no mode grants), and the first person, the admin,
 *     whatever else the headers say (another person's id unmarked, a chosen organisation they are not a member of, a
 *     forged hub-call header, a cookie). A spy module appended to LOCAL_MODULES records the principal each request
 *     authenticates as and stops it there, so every registered endpoint is swept without running a handler. Without
 *     the launch token, with a wrong one, or from a foreign Host, every one is 401.
 *  2. `transaction` and its old name `withTenant` are a plain transaction: they commit when `fn` resolves, roll back
 *     when it throws, ignore the scope, run no statement of their own (on SQLite and on the old hosted database compiler), and
 *     reuse a transaction they are handed instead of opening a second one.
 *
 * Mutants, each caught: the local identity honouring an unmarked person header (another person reaches every route);
 * a principal built by hand instead of by `principalFor` (alone, the core guard turns every route into a 401; with the
 * guard switched off too, it reaches every route); and `withTenant`
 * still setting an org scope (`set_config('app.org_id', …)`: refused by SQLite, and seen on the old hosted database compiler).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  sql,
  type KyselyPlugin,
  type Transaction,
} from 'kysely';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ENDPOINTS, type EndpointId } from '../../../src/api/contract/index.ts';
import { localIdentitySeams, resetLocalIdentitySeams } from '../../features/auth/local.ts';
import { LOCAL_MODULES } from '../../features/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import type { CoreTables } from '../db/database.ts';
import { createDb, type DbHandle } from '../db/port.ts';
import { forwardedPerson } from '../http/client-ip.ts';
import { resetTenancySeams, tenancySeams, transaction, withTenant } from '../db/tenancy.ts';
import { HttpError } from '../errors.ts';
import { defineModule } from '../module.ts';
import {
  LOCAL_ORG_ID,
  LOCAL_SERVER_CONTEXT,
  LOCAL_SESSION_ID,
  LOCAL_USER_ID,
  principalSeams,
  resetPrincipalSeams,
  type Principal,
} from './principal.ts';

const TOKEN = randomBytes(24).toString('hex');
/** A second, real person (made in `beforeAll`) with their own personal organisation. */
const SOMEONE_ELSE = randomUUID();
const SOMEONE_ELSE_ORG = randomUUID();
const SENTINEL = 'verify-local-principal: the spy stopped this request';

/** Every header a request could try to name someone else with. */
const SPOOFED: Readonly<Record<string, string>> = {
  'x-user-id': SOMEONE_ELSE,
  'x-person-id': SOMEONE_ELSE,
  'x-cuck-person': SOMEONE_ELSE,
  // The LAN page's own person header, without the forwarder's mark, and a chosen organisation the admin is not in.
  'x-cuck-signed-in': SOMEONE_ELSE,
  'x-cuck-user': SOMEONE_ELSE,
  'x-cuck-account': SOMEONE_ELSE_ORG,
  'x-org-id': randomUUID(),
  'x-organization-id': randomUUID(),
  'x-cuck-hub-call': randomBytes(32).toString('hex'),
  'x-forwarded-user': SOMEONE_ELSE,
  cookie: `session=${randomBytes(16).toString('hex')}; org=${randomUUID()}`,
};

/** The principal each request authenticated as, then a 409 before any handler runs. */
const recorded: Principal[] = [];
const spyModule = defineModule({
  id: 'verify-local-principal-spy',
  hooks: {
    enrichPrincipal(principal) {
      recorded.push(principal);
      return Promise.reject(new HttpError('conflict', SENTINEL));
    },
  },
});

const pathOf = (path: string): string => path.replace(/:[A-Za-z]+/g, () => randomUUID());

/** The one person's mode grants are exactly LOCAL_SERVER_CONTEXT's (Auto, never Bypass), whatever a header says. */
const holdsLocalModes = (principal: Principal): boolean => {
  const held = [...(principal.server?.permissions ?? [])].sort();
  const local = [...LOCAL_SERVER_CONTEXT.permissions].sort();
  return held.length === local.length && held.every((permission, i) => permission === local[i]);
};

const isLocal = (principal: Principal): boolean =>
  principal.userId === LOCAL_USER_ID &&
  principal.sessionId === LOCAL_SESSION_ID &&
  principal.org?.id === LOCAL_ORG_ID &&
  holdsLocalModes(principal);

/** The second person as the forwarder named them: in their own organisation, no mode grants, not an admin. */
const isSomeoneElse = (principal: Principal): boolean =>
  principal.userId === SOMEONE_ELSE &&
  principal.org?.id === SOMEONE_ELSE_ORG &&
  (principal.server?.permissions.size ?? 0) === 0 &&
  principal.server?.admin !== true;

describe('verify-local-principal: only the forwarder names a person (L.12, accounts phase 2, sqlite)', () => {
  let t: TestServer;
  let signedIn: EndpointId[];

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN }, [...LOCAL_MODULES, spyModule]);
    signedIn = t.built.endpoints.filter((id) => !ENDPOINTS[id].anonymous);
    await sql`insert into users (id, email, email_normalized, display_name)
      values (${SOMEONE_ELSE}, 'someone@example.com', 'someone@example.com', 'Someone')`.execute(t.handle.db);
    await sql`insert into orgs (id, name, personal) values (${SOMEONE_ELSE_ORG}, 'Someone', 1)`.execute(t.handle.db);
    await sql`insert into org_members (org_id, user_id, role_id)
      values (${SOMEONE_ELSE_ORG}, ${SOMEONE_ELSE}, 'owner')`.execute(t.handle.db);
  });
  afterAll(async () => t.close());
  afterEach(() => {
    resetLocalIdentitySeams();
    resetPrincipalSeams();
  });

  /** Sweeps every signed-in endpoint with `headers`; answers what went wrong (empty: every one was `expected`). */
  const sweep = async (
    headers: Readonly<Record<string, string>>,
    expected: (principal: Principal) => boolean = isLocal,
  ): Promise<string[]> => {
    const problems: string[] = [];
    for (const id of signedIn) {
      const row = ENDPOINTS[id];
      recorded.length = 0;
      const response = await t.request(row.method, pathOf(row.path), { headers });
      const principal = recorded[0];
      if (response.statusCode !== 409 || !response.body.includes(SENTINEL) || principal === undefined) {
        problems.push(`${id}: ${String(response.statusCode)}, no principal recorded`);
      } else if (!expected(principal)) {
        problems.push(
          `${id}: authenticated as ${principal.userId} (org ${principal.org?.id ?? 'none'}, modes ${[...(principal.server?.permissions ?? [])].join('+') || 'none'})`,
        );
      }
    }
    return problems;
  };

  const statuses = async (headers: Readonly<Record<string, string>>): Promise<Set<number>> => {
    const seen = new Set<number>();
    for (const id of signedIn) {
      const row = ENDPOINTS[id];
      seen.add((await t.request(row.method, pathOf(row.path), { headers })).statusCode);
    }
    return seen;
  };

  it("without the forwarder's mark every kept signed-in route is the admin, whatever the headers say", async () => {
    expect(signedIn.length).toBeGreaterThan(100);
    expect(await sweep({ authorization: `Bearer ${TOKEN}` })).toEqual([]);
    expect(await sweep({ ...SPOOFED, authorization: `Bearer ${TOKEN}` })).toEqual([]);
  });

  it('the forwarder names a person: every route is them, in their organisation, with no mode grants', async () => {
    const marked = forwardedPerson(SOMEONE_ELSE) as Record<string, string>;
    expect(await sweep({ ...marked, authorization: `Bearer ${TOKEN}` }, isSomeoneElse)).toEqual([]);
  });

  it('without the launch token, with a wrong one, or from a foreign Host, every route is 401', async () => {
    recorded.length = 0;
    expect([...(await statuses(SPOOFED))]).toEqual([401]);
    expect([...(await statuses({ ...SPOOFED, authorization: `Bearer ${randomBytes(24).toString('hex')}` }))]).toEqual([
      401,
    ]);
    expect([...(await statuses({ authorization: `Bearer ${TOKEN}`, host: 'evil.example' }))]).toEqual([401]);
    expect(recorded).toEqual([]);
  });

  it('mutant: the local identity honours an unmarked person header — caught (another person reaches every route)', async () => {
    localIdentitySeams.personOf = (headers) =>
      typeof headers['x-cuck-signed-in'] === 'string' ? headers['x-cuck-signed-in'] : LOCAL_USER_ID;
    const problems = await sweep({ ...SPOOFED, authorization: `Bearer ${TOKEN}` });
    expect(problems).toHaveLength(signedIn.length);
    expect(problems[0]).toContain(`authenticated as ${SOMEONE_ELSE}`);
  });

  /** A principal built by hand for the second person, not by principalFor (no mark), holding the admin's modes. */
  const byHand = () => {
    localIdentitySeams.personOf = () => SOMEONE_ELSE;
    localIdentitySeams.principalOf = (_db, userId, now) =>
      Promise.resolve({
        userId,
        sessionId: LOCAL_SESSION_ID,
        email: 'someone@example.com',
        displayName: 'Someone',
        emailVerified: true,
        reauthAt: now,
        org: { id: LOCAL_ORG_ID, roleId: 'owner', permissions: new Set<string>() },
        server: LOCAL_SERVER_CONTEXT,
      });
  };

  it('mutant: a principal built by hand, not by principalFor — caught (core refuses it: 401)', async () => {
    byHand();
    const problems = await sweep({ authorization: `Bearer ${TOKEN}` });
    expect(problems).toHaveLength(signedIn.length);
    expect(problems[0]).toMatch(/401, no principal recorded/);
  });

  it('mutant: the same with the core guard off — caught (it reaches every route)', async () => {
    byHand();
    principalSeams.isKnownPerson = () => true;
    const problems = await sweep({ authorization: `Bearer ${TOKEN}` });
    expect(problems).toHaveLength(signedIn.length);
    expect(problems[0]).toContain(`authenticated as ${SOMEONE_ELSE}`);
  });
});

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
type ProbeTables = { probe: { id: string } };

/** A plugin counting every statement compiled through it (begin/commit are not statements: drivers run those). */
function counting(): { readonly plugin: KyselyPlugin; readonly statements: string[] } {
  const statements: string[] = [];
  return {
    statements,
    plugin: {
      transformQuery: (args) => {
        statements.push(args.node.kind);
        return args.node;
      },
      transformResult: (args) => Promise.resolve(args.result),
    },
  };
}

const orgScopeMutant = async (trx: Transaction<unknown>): Promise<void> => {
  await sql`select set_config('app.org_id', ${LOCAL_ORG_ID}, true)`.execute(trx);
};

describe('verify-local-principal: withTenant is a plain transaction (L.12, sqlite)', () => {
  let dir: string;
  let handle: DbHandle;
  let db: Kysely<CoreTables & ProbeTables>;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-local-principal-'));
    handle = createDb({ url: join(dir, 'probe.db') });
    db = handle.db.$extendTables<ProbeTables>();
    await sql`create table probe (id text primary key)`.execute(db);
  });
  afterAll(async () => {
    await handle.close();
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    resetTenancySeams();
  });

  const has = async (id: string): Promise<boolean> =>
    (await db.selectFrom('probe').select('id').where('id', '=', id).executeTakeFirst()) !== undefined;
  const insert = (trx: Kysely<CoreTables & ProbeTables>, id: string) =>
    trx.insertInto('probe').values({ id }).execute();

  /** Commit and rollback through each way in; answers what went wrong (empty: all four behave). */
  const commitAndRollback = async (): Promise<string[]> => {
    const problems: string[] = [];
    const ways: Record<string, (fn: (trx: Kysely<CoreTables & ProbeTables>) => Promise<void>) => Promise<void>> = {
      transaction: (fn) => transaction(db, fn),
      withTenant: (fn) => withTenant(db, { userId: SOMEONE_ELSE, orgId: randomUUID() }, fn),
      'handle.transaction': (fn) => handle.transaction((trx) => fn(trx.$extendTables<ProbeTables>())),
      'handle.withTenant': (fn) =>
        handle.withTenant({ userId: SOMEONE_ELSE, orgId: null }, (trx) => fn(trx.$extendTables<ProbeTables>())),
    };
    for (const [name, way] of Object.entries(ways)) {
      const kept = randomUUID();
      try {
        await way(async (trx) => {
          await insert(trx, kept);
        });
        if (!(await has(kept))) problems.push(`${name}: did not commit`);
      } catch (error) {
        problems.push(`${name}: commit failed (${(error as Error).message})`);
      }
      const dropped = randomUUID();
      const boom = new Error('boom');
      const thrown = await way(async (trx) => {
        await insert(trx, dropped);
        throw boom;
      }).catch((error: unknown) => error);
      if (thrown !== boom) problems.push(`${name}: rethrew ${String(thrown)}`);
      if (await has(dropped)) problems.push(`${name}: did not roll back`);
    }
    return problems;
  };

  it('commits when fn resolves and rolls back when it throws, whatever the scope says', async () => {
    expect(await commitAndRollback()).toEqual([]);
  });

  it('reuses a transaction it is handed: one unit, rolled back as one', async () => {
    const outer = randomUUID();
    const inner = randomUUID();
    type Probe = CoreTables & ProbeTables;
    const thrown = await transaction<Probe, never>(db, async (trx) => {
      await insert(trx, outer);
      await withTenant<Probe, unknown>(trx, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID }, async (same) => {
        expect(same).toBe(trx);
        await insert(same, inner);
      });
      throw new Error('outer fails');
    }).catch((error: unknown) => error);
    expect((thrown as Error).message).toBe('outer fails');
    expect(await has(outer)).toBe(false);
    expect(await has(inner)).toBe(false);
  });

  it('runs no statement of its own, on SQLite and on the Postgres compiler', async () => {
    const onSqlite = counting();
    await transaction(db.withPlugin(onSqlite.plugin), (trx) => trx.selectFrom('probe').select('id').execute());
    expect(onSqlite.statements).toEqual(['SelectQueryNode']);

    const onPostgres = counting();
    const pg = new Kysely<ProbeTables>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (kysely) => new PostgresIntrospector(kysely),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
      plugins: [onPostgres.plugin],
    });
    await withTenant(pg, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID }, (trx) =>
      trx.selectFrom('probe').select('id').execute(),
    );
    expect(onPostgres.statements).toEqual(['SelectQueryNode']);
    await pg.destroy();
  });

  it('mutant: withTenant still sets an org scope — caught on both', async () => {
    tenancySeams.enter = orgScopeMutant;
    const problems = await commitAndRollback();
    expect(problems.length).toBeGreaterThanOrEqual(4);
    expect(problems.join('\n')).toMatch(/commit failed \(.*set_config/);

    const onPostgres = counting();
    const pg = new Kysely<ProbeTables>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (kysely) => new PostgresIntrospector(kysely),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
      plugins: [onPostgres.plugin],
    });
    await withTenant(pg, { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID }, (trx) =>
      trx.selectFrom('probe').select('id').execute(),
    );
    expect(onPostgres.statements).not.toEqual(['SelectQueryNode']);
    await pg.destroy();
  });
});
