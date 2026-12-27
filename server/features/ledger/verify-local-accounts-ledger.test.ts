/**
 * L.4 part 1 proof: AI accounts, the ledger and the models run in the local app (SQLite), as the person
 * uses them, across launches. The REAL engine (server/main.ts, the desktop app's environment, a fresh SQLite file in a
 * fresh app folder) answers every request; a stand-in vendor answers the one model call.
 *
 *   launch 1 (ANTHROPIC_API_KEY set)  the environment's key is listed, held in memory; a key is saved as an account
 *                                     (the vault); it is assigned to a project and as the app default; "Billed to"
 *                                     names it for both; a project borrowing another project's pool is refused
 *   one call                          the billing router opens the SAVED key (by hash, in a new process) and writes a
 *                                     priced ledger row
 *   launch 2 (no ANTHROPIC_API_KEY)   the account, its key hint, both pools, the ledger row (with its price, account
 *                                     and pool) and the usage meter all survive; the environment's key is gone
 *
 * Negative control: the same flow against an engine whose LOCAL_MODULES lack accounts, ledger and models fails.
 * Mutant: local mode's pool rule weakened so a project may borrow another project's pool (`localPoolRules`) is caught
 * by the strict check, which the real engine passes.
 *
 * Child processes, never this process, for the engine: each launch is its own Node, as the app starts it. The file
 * vault is used (no session bus reaches a child), so the person's keychain is never touched.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type {
  AccountReport,
  AiAccount,
  AiAccountUsage,
  AiBilledTo,
  AiPool,
  LedgerPage,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { localPoolRules, resetLocalPoolRules } from '../accounts/service.ts';
import { LOCAL_USER_ID } from '../auth/local.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const CHILD = join(import.meta.dirname, 'testing', 'local-ai-child.ts');

const SAVED_KEY = `sk-ant-api03-saved-${randomBytes(12).toString('hex')}`;
const ENV_KEY = `sk-ant-api03-env-${randomBytes(12).toString('hex')}`;
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** The environment the desktop app gives the engine (src-tauri engine.rs), with no keychain and no secret. */
function launcherEnv(dir: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'],
    HOME: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: randomBytes(32).toString('hex'),
    DATABASE_URL: `sqlite:${join(dir, 'app.db')}`,
    PROJECTS_ROOT: join(dir, 'projects'),
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'silent',
    LAN_PORT: '0',
    LOCAL_VAULT_STORE: 'file',
    ...extra,
  };
}

/** A request as the app makes it: loopback, the launch token. */
type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; json: unknown }>;

interface Engine {
  readonly call: Call;
  stop(): Promise<void>;
}

const running = new Set<ChildProcess>();

/** Starts an engine (`main.ts`, or the child launcher with arguments) and waits for its ready line. */
function launch(env: NodeJS.ProcessEnv, entry: readonly string[]): Promise<Engine> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [...entry], { env, cwd: SERVER_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error('no engine-ready line within 60 s'));
    }, 60_000);
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    child.once('exit', (code) => {
      clearTimeout(timer);
      running.delete(child);
      fail(new Error(`the engine exited (${String(code)}) before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      child.removeAllListeners('exit');
      const base = `http://127.0.0.1:${match[1] ?? ''}`;
      const token = env['LOCAL_TOKEN'] ?? '';
      const call: Call = async (method, path, body) => {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const text = await response.text();
        let json: unknown;
        try {
          json = text === '' ? null : JSON.parse(text);
        } catch {
          json = text;
        }
        return { status: response.status, json };
      };
      done({
        call,
        stop: () =>
          new Promise((stopped) => {
            child.once('exit', () => {
              running.delete(child);
              stopped();
            });
            child.kill('SIGTERM');
          }),
      });
    });
  });
}

/** One model call through the billing router in a process of its own, on the same app folder. */
function bill(env: NodeJS.ProcessEnv, projectId: string, extra: readonly string[]): Promise<Record<string, unknown>> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [CHILD, 'bill', projectId, ...extra], {
      env: { ...env, EXPECT_KEY_SHA256: sha256(SAVED_KEY) },
      cwd: SERVER_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.add(child);
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    child.once('exit', (code) => {
      running.delete(child);
      const line = out.trim().split('\n').at(-1) ?? '';
      try {
        done(JSON.parse(line) as Record<string, unknown>);
      } catch {
        fail(new Error(`bill exited ${String(code)} without an answer: ${err.slice(-2000)}`));
      }
    });
  });
}

/** Turns a call into its JSON answer, recording a failure (and answering null) when it is not 200. */
function expectOk(failures: string[]) {
  return async <T>(call: Call, what: string, method: string, path: string, body?: unknown): Promise<T | null> => {
    const answer = await call(method, path, body);
    if (answer.status !== 200) {
      failures.push(`${what}: ${String(answer.status)} ${JSON.stringify(answer.json).slice(0, 300)}`);
      return null;
    }
    return answer.json as T;
  };
}

/**
 * Strict: a project never borrows another project's account. Through the API (the refusal, then what "Billed to"
 * answers once the project's own account is gone), and, where `plant` is given, through a pool row written straight
 * into the database (what the read side does with a borrow the API would never have stored).
 */
async function checkProjectNeverBorrows(call: Call, plant?: (projectId: string, lenderId: string) => Promise<void>) {
  const failures: string[] = [];
  const ok = expectOk(failures);
  const account = (label: string) =>
    ok<AiAccount>(call, `add ${label}`, 'POST', '/v1/ai-accounts', {
      label,
      vendor: 'anthropic',
      scope: 'person',
      secret: `sk-ant-api03-${label}-${randomBytes(12).toString('hex')}`,
    });
  const project = async (name: string) =>
    (
      await ok<{ id: string }>(call, `project ${name}`, 'POST', '/v1/code/projects', {
        name,
        source: { kind: 'empty' },
      })
    )?.id;
  const mine = await account('strict-mine');
  const theirs = await account('strict-theirs');
  const p = await project('Strict P');
  const q = await project('Strict Q');
  if (mine === null || theirs === null || p === undefined || q === undefined) return failures;
  await ok(call, 'Q pool', 'PUT', '/v1/ai-pools', {
    level: 'project',
    ownerId: q,
    accountIds: [theirs.id],
    borrowFrom: null,
  });
  const borrow = await call('PUT', '/v1/ai-pools', {
    level: 'project',
    ownerId: p,
    accountIds: [mine.id],
    borrowFrom: { level: 'project', ownerId: q },
  });
  if (borrow.status === 200) failures.push('a project was allowed to borrow another project’s pool');
  else {
    await ok(call, 'P pool', 'PUT', '/v1/ai-pools', {
      level: 'project',
      ownerId: p,
      accountIds: [mine.id],
      borrowFrom: null,
    });
    if (plant !== undefined) await plant(p, q);
  }
  // P's own account goes: P has nobody to pay, and must not reach for Q's.
  await ok(call, 'revoke', 'PATCH', `/v1/ai-accounts/${mine.id}`, { revoked: true });
  const billed = await ok<AiBilledTo>(call, 'billed-to P', 'GET', `/v1/ai-billed-to?projectId=${p}`);
  if (billed !== null && billed.account !== null) {
    failures.push(`project P is billed to ${billed.account.label} (${billed.borrowed ? 'borrowed' : 'its own'})`);
  }
  return failures;
}

interface Launcher {
  readonly entry: readonly string[];
  readonly billArgs: readonly string[];
}

/** The whole flow on one fresh app folder; its failures (none on the real engine). */
async function accountsLedgerFlow(launcher: Launcher): Promise<string[]> {
  const failures: string[] = [];
  const ok = expectOk(failures);
  const dir = await mkdtemp(join(tmpdir(), 'local-accounts-ledger-'));
  try {
    // ── launch 1: the environment's key in memory; a saved key; a project pool and the app default ──────────────
    const first = await launch(launcherEnv(dir, { ANTHROPIC_API_KEY: ENV_KEY }), launcher.entry);
    let account: AiAccount | null = null;
    let projectId: string | undefined;
    try {
      const listed = await ok<{ accounts: AiAccount[] }>(first.call, 'list (launch 1)', 'GET', '/v1/ai-accounts');
      const fromEnv = listed?.accounts.find((a) => a.id === ENV_ACCOUNT_IDS.anthropic);
      if (listed !== null && fromEnv === undefined) failures.push('the environment’s key is not listed in launch 1');
      if (fromEnv !== undefined && fromEnv.secretHint !== ENV_KEY.slice(-4))
        failures.push('the environment’s key shows the wrong hint');
      account = await ok<AiAccount>(first.call, 'save a key', 'POST', '/v1/ai-accounts', {
        label: 'Saved key',
        vendor: 'anthropic',
        scope: 'person',
        secret: SAVED_KEY,
      });
      projectId = (
        await ok<{ id: string }>(first.call, 'make a project', 'POST', '/v1/code/projects', {
          name: 'Billed',
          source: { kind: 'empty' },
        })
      )?.id;
      if (account !== null && projectId !== undefined) {
        await ok(first.call, 'project pool', 'PUT', '/v1/ai-pools', {
          level: 'project',
          ownerId: projectId,
          accountIds: [account.id],
          borrowFrom: null,
        });
        await ok(first.call, 'app default', 'PUT', '/v1/ai-pools', {
          level: 'person',
          ownerId: LOCAL_USER_ID,
          accountIds: [account.id],
          borrowFrom: null,
        });
        const forProject = await ok<AiBilledTo>(
          first.call,
          'billed-to (project)',
          'GET',
          `/v1/ai-billed-to?projectId=${projectId}`,
        );
        if (forProject !== null && (forProject.account?.id !== account.id || forProject.poolLevel !== 'project'))
          failures.push(`the project is billed to ${JSON.stringify(forProject)}`);
        const byDefault = await ok<AiBilledTo>(first.call, 'billed-to (default)', 'GET', '/v1/ai-billed-to');
        if (byDefault !== null && (byDefault.account?.id !== account.id || byDefault.poolLevel !== 'person'))
          failures.push(`unpooled work is billed to ${JSON.stringify(byDefault)}`);
      }
      failures.push(...(await checkProjectNeverBorrows(first.call)));
    } finally {
      await first.stop();
    }
    if (account === null || projectId === undefined) return failures;

    // ── one call: the saved key opened from the vault in a new process; a priced row written ───────────────────
    const billed = await bill(launcherEnv(dir), projectId, launcher.billArgs);
    if (billed['opened'] !== true) failures.push(`the vendor was not handed the saved key: ${JSON.stringify(billed)}`);
    const cost = typeof billed['costUsd'] === 'number' ? billed['costUsd'] : null;
    if (cost === null || cost <= 0) failures.push(`the call has no price: ${JSON.stringify(billed)}`);

    // ── launch 2: no environment key; everything saved survives ──────────────────────────────────────────────
    const second = await launch(launcherEnv(dir), launcher.entry);
    try {
      const listed = await ok<{ accounts: AiAccount[] }>(second.call, 'list (launch 2)', 'GET', '/v1/ai-accounts');
      const kept = listed?.accounts.find((a) => a.id === account.id);
      if (listed !== null && kept === undefined) failures.push('the saved account is gone after the relaunch');
      if (kept !== undefined && kept.secretHint !== SAVED_KEY.slice(-4)) failures.push('the saved key lost its hint');
      if (listed?.accounts.some((a) => a.id === ENV_ACCOUNT_IDS.anthropic) === true)
        failures.push('the environment’s key outlived its launch');
      const pools = await ok<{ pools: AiPool[] }>(second.call, 'pools', 'GET', '/v1/ai-pools');
      const has = (level: string, ownerId: string) =>
        pools?.pools.some(
          (pool) => pool.level === level && pool.ownerId === ownerId && pool.accountIds.includes(account.id),
        );
      if (pools !== null && (has('project', projectId) !== true || has('person', LOCAL_USER_ID) !== true))
        failures.push(`the pools did not survive: ${JSON.stringify(pools)}`);
      const page = await ok<LedgerPage>(second.call, 'ledger', 'GET', `/v1/ai-ledger?limit=10&projectId=${projectId}`);
      const rows = page?.rows.filter((row) => row.outcome === 'ok') ?? [];
      const row = rows[0];
      if (page !== null && (rows.length !== 1 || row === undefined))
        failures.push(`ledger rows: ${JSON.stringify(page)}`);
      else if (row !== undefined) {
        if (row.accountId !== account.id || row.poolLevel !== 'project' || row.borrowed || row.misbilled)
          failures.push(`the row's account and reason: ${JSON.stringify(row)}`);
        if (row.costUsd === null || cost === null || Math.abs(row.costUsd - cost) > 1e-9)
          failures.push(`the row's price ${String(row.costUsd)} is not the call's ${String(cost)}`);
        if (row.inputTokens !== 12_000 || row.outputTokens !== 3_000) failures.push('the row lost its tokens');
      }
      const usage = await ok<AiAccountUsage>(second.call, 'usage', 'GET', `/v1/ai-accounts/${account.id}/usage`);
      if (
        usage !== null &&
        (usage.requests !== 1 || usage.spent === null || cost === null || Math.abs(usage.spent - cost) > 1e-9)
      )
        failures.push(`the usage meter: ${JSON.stringify(usage)}`);
      const report = await ok<AccountReport>(second.call, 'report', 'GET', '/v1/ai-ledger/accounts');
      if (report !== null && report.accounts.find((a) => a.accountId === account.id)?.requests !== 1)
        failures.push(`the account report: ${JSON.stringify(report)}`);
      const stillBilled = await ok<AiBilledTo>(
        second.call,
        'billed-to (launch 2)',
        'GET',
        `/v1/ai-billed-to?projectId=${projectId}`,
      );
      if (stillBilled !== null && stillBilled.account?.id !== account.id) failures.push('the project lost its account');
    } finally {
      await second.stop();
    }
    return failures;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

afterAll(() => {
  for (const child of running) child.kill('SIGKILL');
});

describe('L.4: AI accounts, the ledger and the models in the local app, across launches', () => {
  it('the real engine (server/main.ts): saved, assigned, billed, relaunched; the environment key gone', async () => {
    expect(await accountsLedgerFlow({ entry: [MAIN], billArgs: [] })).toEqual([]);
  }, 180_000);

  it('negative control: an engine without the accounts, ledger and models modules fails the flow', async () => {
    const failures = await accountsLedgerFlow({ entry: [CHILD, 'serve', '--without-ai'], billArgs: ['--without-ai'] });
    expect(failures).toContainEqual(expect.stringMatching(/^list \(launch 1\): 404/));
    expect(failures).toContainEqual(expect.stringMatching(/^save a key: 404/));
  }, 180_000);
});

describe('L.4 strict: a project never borrows another project’s account (local mode, in-process mutant)', () => {
  let t: TestServer;
  let root: string;
  const call: Call = async (method, path, body) => {
    const response = await t.request(method, path, body === undefined ? {} : { body });
    return { status: response.statusCode, json: response.json<unknown>() };
  };
  /** A pool row written straight into the database: P borrows Q (what the API never stores). */
  const plant = async (projectId: string, lenderId: string) => {
    await t.handle.db
      .$extendTables<{
        ai_pools: { owner_id: string; level: string; borrow_level: string | null; borrow_owner_id: string | null };
      }>()
      .updateTable('ai_pools')
      .set({ borrow_level: 'project', borrow_owner_id: lenderId })
      .where('level', '=', 'project')
      .where('owner_id', '=', projectId)
      .execute();
  };

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'local-strict-'));
    t = await testServer({ PROJECTS_ROOT: root });
  });
  afterEach(() => {
    resetLocalPoolRules();
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  it('the real rule: refused at the API, and a planted borrow is never followed', async () => {
    expect(await checkProjectNeverBorrows(call, plant)).toEqual([]);
  });

  it('MUTANT: a rule that lets a project borrow another project’s pool is caught', async () => {
    localPoolRules.mayBorrow = () => true;
    const failures = await checkProjectNeverBorrows(call, plant);
    expect(failures).toContain('a project was allowed to borrow another project’s pool');
    expect(failures).toContain('project P is billed to strict-theirs (borrowed)');
  });

  it('MUTANT (read side only): a planted borrow followed is caught even when the API refuses', async () => {
    const real = localPoolRules.mayBorrow;
    let writes = 0;
    // The API's check (the first call per request, made by setPool) stays real; the read side lets anything through.
    localPoolRules.mayBorrow = (pool, lender) => {
      writes += 1;
      return writes <= 1 ? real(pool, lender) : true;
    };
    expect(await checkProjectNeverBorrows(call, plant)).toEqual(['project P is billed to strict-theirs (borrowed)']);
  });
});
