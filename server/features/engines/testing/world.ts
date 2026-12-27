/**
 * The verifiers' world (verify-engines, verify-ai-accounts subscription half): the REAL server and its SQLite
 * database, with the scripted stand-in binaries and NO vendor key. Alice is the app's one person and bob does not
 * exist (`bob`, `bobActor` and `z` are null, L.9).
 *
 *   alice: subscription accounts X and Y (each folder signed in as the real binary would after its own `/login`, with
 *          a token-shaped value this server never reads), and an OpenAI-compatible key account K;
 *   projects: P1 → X, P2 → Y, P3 with no Claude account, P4 whose pool bills K (OpenCode);
 *   bob: his own subscription Z, which alice can never see.
 */
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AiAccount, CodeProject } from '../../../../src/api/contract/index.ts';
import { testServer, type Signed, type TestServer } from '../../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import { sealingKey } from '../../accounts/context.ts';
import type { AccountsEnv, Actor } from '../../accounts/service.ts';
import { ensureAccountFolders } from '../sign-in.ts';
import { standInBinary, standInSignIn } from './stand-ins.ts';

/** A token-shaped value, built from parts so no scanner mistakes the test for a leak. */
export const fakeToken = (): string => ['sk', 'ant', 'oat01', randomBytes(24).toString('hex')].join('-');
/** A key with no well-known shape: only the run's own redactor can recognise it. */
export const shapelessKey = (): string => ['zq', randomBytes(20).toString('hex')].join('_');

/** The old hosted build's second person and their account (a check that needs them runs on the old hosted database only). */
export function secondPerson(world: World): { readonly bob: Signed; readonly bobActor: Actor; readonly z: AiAccount } {
  if (world.bob === null || world.bobActor === null || world.z === null)
    throw new Error('this check needs a second person (server mode, Postgres)');
  return { bob: world.bob, bobActor: world.bobActor, z: world.z };
}

export interface World {
  readonly t: TestServer;
  readonly alice: Signed;
  /** The old hosted build's second person; null in local mode (one person). */
  readonly bob: Signed | null;
  readonly actor: Actor;
  readonly bobActor: Actor | null;
  readonly accountsRoot: string;
  readonly binaries: { readonly 'claude-code': string; readonly opencode: string };
  readonly x: AiAccount;
  readonly y: AiAccount;
  readonly z: AiAccount | null;
  readonly key: AiAccount;
  readonly secrets: { readonly x: string; readonly y: string; readonly z: string; readonly key: string };
  readonly projects: { readonly p1: string; readonly p2: string; readonly p3: string; readonly p4: string };
  readonly projectsRoot: string;
  env(db: AccountsEnv['db']): AccountsEnv;
  inTenant<T>(actor: Actor, fn: (db: AccountsEnv['db']) => Promise<T>): Promise<T>;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the answer's shape
  http<T>(who: Signed, method: string, url: string, body?: unknown): Promise<{ status: number; json: T; raw: string }>;
  close(): Promise<void>;
}

/** `env`: more server settings (a verifier that reads the server's log sets LOG_LEVEL and LOG_FILE). */
export async function makeWorld(env: Readonly<Record<string, string>> = {}): Promise<World> {
  const scratch = await mkdtemp(join(tmpdir(), 'engines-verify-'));
  const projectsRoot = join(scratch, 'projects');
  const accountsRoot = join(scratch, 'engine-accounts');
  const t = await testServer({ ...env, PROJECTS_ROOT: projectsRoot });
  const binaries = {
    'claude-code': await standInBinary(scratch, 'claude'),
    opencode: await standInBinary(scratch, 'opencode'),
  };
  // The one person (L.11): there is no second person since the old hosted build was archived, so `bob` is null.
  const alice = t.local;
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the caller names the answer's shape
  const http: World['http'] = async <T>(who: Signed, method: string, url: string, body?: unknown) => {
    const res = await t.request(method, url, { token: who.accessToken, ...(body === undefined ? {} : { body }) });
    return { status: res.statusCode, json: (res.body === '' ? null : res.json()) as T, raw: res.body };
  };
  const ok = async <T>(who: Signed, method: string, url: string, body?: unknown): Promise<T> => {
    const res = await http<T>(who, method, url, body);
    if (res.status !== 200) throw new Error(`${method} ${url}: ${String(res.status)} ${res.raw}`);
    return res.json;
  };
  const subscription = (who: Signed, label: string) =>
    ok<AiAccount>(who, 'POST', '/v1/ai-accounts', {
      label,
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
    });
  const project = async (name: string) =>
    (await ok<CodeProject>(alice, 'POST', '/v1/code/projects', { name, source: { kind: 'empty' } })).id;

  const secrets = { x: fakeToken(), y: fakeToken(), z: fakeToken(), key: shapelessKey() };
  const x = await subscription(alice, 'acct-X');
  const y = await subscription(alice, 'acct-Y');
  const key = await ok<AiAccount>(alice, 'POST', '/v1/ai-accounts', {
    label: 'acct-K',
    vendor: 'openai-compatible',
    scope: 'organization',
    secret: secrets.key,
    baseUrl: 'https://models.example.com/v1',
  });
  // The owner's one-time sign-in per account, done here as the real binary's `/login` would leave its folder.
  const signIns: (readonly [Actor, AiAccount, string])[] = [
    [actor, x, secrets.x],
    [actor, y, secrets.y],
  ];
  for (const [who, account, token] of signIns) {
    const folders = await ensureAccountFolders(accountsRoot, who.orgId, account.id);
    await standInSignIn(folders.config, account.label, token);
  }
  const projects = {
    p1: await project('P1'),
    p2: await project('P2'),
    p3: await project('P3'),
    p4: await project('P4'),
  };
  await ok(alice, 'PUT', `/v1/ai-claude-accounts/${projects.p1}`, { accountId: x.id });
  await ok(alice, 'PUT', `/v1/ai-claude-accounts/${projects.p2}`, { accountId: y.id });
  await ok(alice, 'PUT', '/v1/ai-pools', {
    level: 'project',
    ownerId: projects.p4,
    accountIds: [key.id],
    borrowFrom: null,
  });

  return {
    t,
    alice,
    bob: null,
    actor,
    bobActor: null,
    accountsRoot,
    binaries,
    x,
    y,
    z: null,
    key,
    secrets,
    projects,
    projectsRoot,
    env: (db) => ({ db, key: sealingKey(t.built.services), now: () => t.now() }),
    // The one person's database is the handle itself.
    inTenant: (_who, fn) => fn(t.handle.db),
    http,
    async close() {
      await t.close();
      await rm(scratch, { recursive: true, force: true });
    },
  };
}
