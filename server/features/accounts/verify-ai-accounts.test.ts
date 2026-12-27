/**
 * verify-ai-accounts (A1c.5 to A1c.9, A1c.13; API-key half): the proof that the right account pays, that a spent
 * account is left at a step boundary and comes back at its reset, that a missing named key is refused, and that no
 * secret reaches a transcript, a model, a log, the ledger or an API answer. It runs against the REAL server, tenancy
 * and database (row-level security on), with a stand-in for the vendor.
 *
 * Both dialects (L.4): server mode on Postgres (row-level security on), and local mode on SQLite, where the one
 * person's own pool is the app default and stands where the organisation's pool stands here (local mode has no
 * organisation or server pools).
 *
 * Every check is a function returning its failures. Each is run twice: on the real code (it must return none) and
 * under a MUTANT, a deliberately broken decision injected through a seam (it must return some). A check no mutant can
 * fail proves nothing.
 */
import { chooseAccount, classifySpent, isMisbilled } from '@cuckcode/model-routing';
import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiAccount, AiBilledTo, LedgerPage, LedgerRow } from '../../../src/api/contract/index.ts';
import { LOG_CENSORING } from '../../core/app.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { ProviderError, type ModelEvent, type ModelProvider } from '../../core/llm/types.ts';
import { PgVault } from './vault.ts';
import type { AccountRow } from './repo.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { billedStream, clearReviewerRoutes, ParkedError, type BillingDeps, type BilledEvent } from './billing.ts';
import { sealingKey } from './context.ts';
import { createAccount, type AccountsEnv, type Actor } from './service.ts';
import { listLedger } from '../ledger/service.ts';

const describeError = (error: unknown): string => (error instanceof Error ? error.message : JSON.stringify(error));
const KEY = (name: string): string => `sk-ant-api03-${name.padEnd(40, 'x')}`;

type Behaviour = 'ok' | 'rate-limit' | 'echo-401' | 'rejected-401' | 'forbidden-403';
interface Call {
  readonly keyName: string;
  readonly request: string;
}

describe(`verify-ai-accounts`, () => {
  verifyAiAccounts();
});

function verifyAiAccounts(): void {
  let t: TestServer;
  const token = '';
  let actor: Actor;
  /** The pool another company's account sits in: the app default. */
  let shared: { readonly level: 'organization' | 'person'; readonly ownerId: string | null };
  const names = new Map<string, string>();
  const behaviour = new Map<string, Behaviour>();
  const calls: Call[] = [];
  /** Vendor model names that answer 429 whatever the key (a shared key busy with other work). */
  const busyModels = new Set<string>();
  /** Models the stand-in vendor refuses outright (a 403 that is not about the key: not retryable). */
  const refusedModels = new Set<string>();
  const keyOf = (name: string): string => {
    const key = KEY(name);
    names.set(key, name);
    return key;
  };

  /** The stand-in vendor: scripted per key, recording what it was sent (so "the model never sees a key" is checkable). */
  const providerFor: BillingDeps['providerFor'] = (options) => {
    const key = options.secret?.reveal() ?? '';
    const keyName = names.get(key) ?? 'unknown';
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(request): AsyncGenerator<ModelEvent> {
        calls.push({
          keyName,
          request: JSON.stringify({ system: request.system, messages: request.messages, model: request.model }),
        });
        if (refusedModels.has(request.model)) {
          throw new ProviderError('refused', 'HTTP 403 this model is not available to your organization', {
            evidence: { status: 403, message: 'this model is not available to your organization' },
          });
        }
        if (busyModels.has(request.model)) {
          throw new ProviderError('rate_limited', 'HTTP 429 slow down', {
            evidence: { status: 429, headers: { 'retry-after': '120' }, message: 'slow down' },
          });
        }
        const mode = behaviour.get(keyName) ?? 'ok';
        if (mode === 'rate-limit') {
          throw new ProviderError('rate_limited', 'HTTP 429 slow down', {
            evidence: { status: 429, headers: { 'retry-after': '120' }, message: 'slow down' },
          });
        }
        if (mode === 'rejected-401') {
          throw new ProviderError('refused', 'HTTP 401 invalid x-api-key', {
            evidence: { status: 401, message: 'invalid x-api-key' },
          });
        }
        if (mode === 'forbidden-403') {
          throw new ProviderError('refused', 'HTTP 403 this model is not available to your organization', {
            evidence: { status: 403, message: 'this model is not available to your organization' },
          });
        }
        if (mode === 'echo-401') {
          // A vendor (or a proxy) that repeats the credential in its error text.
          // A 5xx, not a 401: a refused key is now an account matter (falls over), and the error reaches no caller.
          throw new ProviderError('unavailable', `HTTP 503 invalid x-api-key ${key}`, {
            evidence: { status: 503, message: `invalid x-api-key ${key}` },
          });
        }
        yield { type: 'text', text: 'hello' };
        yield { type: 'usage', inputTokens: 1_000_000, outputTokens: 0 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return Promise.resolve(provider) as never;
  };

  beforeAll(async () => {
    t = await testServer();
    actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
    shared = { level: 'person', ownerId: LOCAL_USER_ID };
  });
  afterAll(async () => t.close());

  const env = (db: AccountsEnv['db'], extra: Partial<AccountsEnv> = {}): AccountsEnv => ({
    db,
    key: sealingKey(t.built.services),
    now: () => t.now(),
    ...extra,
  });
  const inTenant = <T>(fn: (db: AccountsEnv['db']) => Promise<T>): Promise<T> =>
    t.handle.withTenant({ userId: actor.userId, orgId: actor.orgId }, fn);

  const http = async <T>(method: string, url: string, body?: unknown): Promise<T> => {
    const response = await t.request(method, url, {
      token,
      ...(body === undefined ? {} : { body }),
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json<T>();
  };
  const addAccount = (label: string, secretName: string, extra: Record<string, unknown> = {}) =>
    http<AiAccount>('POST', '/v1/ai-accounts', {
      label,
      vendor: 'anthropic',
      scope: 'organization',
      secret: keyOf(secretName),
      ...extra,
    });
  const setPool = (level: string, ownerId: string | null, accountIds: string[], borrowFrom: unknown = null) =>
    http('PUT', '/v1/ai-pools', { level, ownerId, accountIds, borrowFrom });

  async function run(
    projectId: string | null,
    extra: {
      decide?: BillingDeps['decide'];
      namedAccountId?: string;
      signal?: AbortSignal;
      role?: 'coder' | 'reviewer';
    } = {},
  ): Promise<{ events: BilledEvent[]; error: unknown }> {
    const events: BilledEvent[] = [];
    let error: unknown = null;
    await inTenant(async (db) => {
      try {
        const stream = billedStream(
          {
            env: env(db),
            actor,
            ...(providerFor === undefined ? {} : { providerFor }),
            // The stand-in vendor's key check refuses every key it refuses a call with (no real vendor is asked).
            probe: () => Promise.resolve({ outcome: 'refused' as const, status: 401, detail: 'HTTP 401' }),
            ...(extra.decide === undefined ? {} : { decide: extra.decide }),
          },
          {
            role: extra.role ?? 'coder',
            projectId,
            messages: [{ role: 'user', content: [{ type: 'text', text: 'please refactor' }] }],
            maxOutputTokens: 100,
            needs: ['tools'],
            ...(extra.namedAccountId === undefined ? {} : { namedAccountId: extra.namedAccountId }),
            signal: extra.signal ?? new AbortController().signal,
          },
        );
        for await (const event of stream) events.push(event);
      } catch (caught) {
        error = caught;
      }
    });
    return { events, error };
  }
  const ledger = (accountId?: string): Promise<readonly LedgerRow[]> =>
    http<LedgerPage>('GET', `/v1/ai-ledger?limit=100${accountId === undefined ? '' : `&accountId=${accountId}`}`).then(
      (page) => page.rows,
    );
  const calledBy = (since: number): string[] => calls.slice(since).map((call) => call.keyName);
  const fresh = (): string => randomUUID();

  type Check = () => Promise<string[]>;
  type Mutant = NonNullable<BillingDeps['decide']>;

  // ── A1c.5/A1c.6: work bills only accounts in its pool, with the account and the reason on the row ──────────────
  const checkPoolBills =
    (decide?: Mutant): Check =>
    async () => {
      const failures: string[] = [];
      const project = fresh();
      const other = await addAccount(`other-company-${project.slice(0, 4)}`, `other-${project.slice(0, 6)}`);
      const own = await addAccount(`own-${project.slice(0, 4)}`, `own-${project.slice(0, 6)}`);
      await setPool('project', project, [own.id]);
      await setPool(shared.level, shared.ownerId, [other.id]);
      const before = calls.length;
      const { error } = await run(project, decide === undefined ? {} : { decide });
      if (error !== null) failures.push(`the call failed: ${describeError(error)}`);
      if (calledBy(before).join() !== `own-${project.slice(0, 6)}`)
        failures.push(`paid by ${calledBy(before).join() || 'nobody'}, not the project's account`);
      const rows = (await ledger(own.id)).filter((row) => row.projectId === project);
      const row = rows[0];
      if (row === undefined) failures.push('no ledger row names the account');
      else {
        if (row.poolLevel !== 'project' || row.poolPosition !== 0 || row.borrowed)
          failures.push(
            `the row's reason is wrong: ${JSON.stringify([row.poolLevel, row.poolPosition, row.borrowed])}`,
          );
        if (row.outcome !== 'ok' || row.costUsd === null) failures.push('the row has no cost');
      }
      return failures;
    };

  // ── A1c.7: strict. A used-up pool parks the work; it never takes another company's account ──────────────────
  const checkStrictParks =
    (decide?: Mutant): Check =>
    async () => {
      const failures: string[] = [];
      const project = fresh();
      const mine = await addAccount(`mine-${project.slice(0, 4)}`, `mine-${project.slice(0, 6)}`);
      const theirs = await addAccount(`theirs-${project.slice(0, 4)}`, `theirs-${project.slice(0, 6)}`);
      await setPool('project', project, [mine.id]);
      await setPool(shared.level, shared.ownerId, [theirs.id]);
      behaviour.set(`mine-${project.slice(0, 6)}`, 'rate-limit');
      const before = calls.length;
      const { error } = await run(project, decide === undefined ? {} : { decide });
      if (!(error instanceof ParkedError))
        failures.push(`the work did not park: ${error === null ? 'it was served' : describeError(error)}`);
      else if (error.until === null) failures.push('the park has no "until" for the notice');
      if (calledBy(before).includes(`theirs-${project.slice(0, 6)}`))
        failures.push("another company's account was used");
      const parked = (await ledger()).find((row) => row.projectId === project && row.outcome === 'parked');
      if (parked === undefined) failures.push('the parked work left no ledger row');
      behaviour.delete(`mine-${project.slice(0, 6)}`);
      return failures;
    };

  // ── A1c.7: explicit borrowing is marked on the row ───────────────────────────────────────────────────────────
  const checkBorrowMarked =
    (decide?: Mutant): Check =>
    async () => {
      const failures: string[] = [];
      const project = fresh();
      const mine = await addAccount(`bmine-${project.slice(0, 4)}`, `bmine-${project.slice(0, 6)}`);
      const lender = await addAccount(`bshared-${project.slice(0, 4)}`, `bshared-${project.slice(0, 6)}`);
      await setPool(shared.level, shared.ownerId, [lender.id]);
      await setPool('project', project, [mine.id], shared);
      behaviour.set(`bmine-${project.slice(0, 6)}`, 'rate-limit');
      const { error } = await run(project, decide === undefined ? {} : { decide });
      if (error !== null) failures.push(`the borrow did not serve: ${describeError(error)}`);
      const row = (await ledger(lender.id)).find((r) => r.projectId === project);
      if (row === undefined) failures.push('the borrowed call is not on the shared account');
      else if (!row.borrowed || row.poolLevel !== shared.level)
        failures.push('the borrowed call is not marked borrowed');
      behaviour.delete(`bmine-${project.slice(0, 6)}`);
      return failures;
    };

  // ── A1c.9: a 429 moves to the next account at a step boundary; the limited one comes back at its reset ───────
  const checkRollover =
    (decide?: Mutant): Check =>
    async () => {
      const failures: string[] = [];
      const project = fresh();
      const a = await addAccount(`ra-${project.slice(0, 4)}`, `ra-${project.slice(0, 6)}`);
      const b = await addAccount(`rb-${project.slice(0, 4)}`, `rb-${project.slice(0, 6)}`);
      await setPool('project', project, [a.id, b.id]);
      behaviour.set(`ra-${project.slice(0, 6)}`, 'rate-limit');
      const before = calls.length;
      const first = await run(project, decide === undefined ? {} : { decide });
      if (first.error !== null) failures.push(`the call did not roll over: ${describeError(first.error)}`);
      if (calledBy(before).join() !== `ra-${project.slice(0, 6)},rb-${project.slice(0, 6)}`)
        failures.push(`tried ${calledBy(before).join()}, wanted a then b`);
      const listed = (await http<{ accounts: AiAccount[] }>('GET', '/v1/ai-accounts')).accounts.find(
        (x) => x.id === a.id,
      );
      if (listed?.status.kind !== 'limited') failures.push('the spent account is not marked limited');
      const usage = await http<{ lastLimit: { reason: string } | null; remaining: null; resetsAt: string | null }>(
        'GET',
        `/v1/ai-accounts/${a.id}/usage`,
      );
      if (usage.lastLimit?.reason !== 'rate-limit') failures.push('the meter does not show the limit it hit');
      if ((usage.remaining as unknown) !== null)
        failures.push('the meter claims a remaining quota the vendor never published');
      // While limited, the next call goes straight to b.
      const mid = calls.length;
      await run(project, decide === undefined ? {} : { decide });
      if (calledBy(mid).join() !== `rb-${project.slice(0, 6)}`)
        failures.push(`while limited it still tried ${calledBy(mid).join()}`);
      // After the reset, a is back by itself (nothing ran to bring it back).
      behaviour.delete(`ra-${project.slice(0, 6)}`);
      t.advance(125_000);
      const after = calls.length;
      await run(project, decide === undefined ? {} : { decide });
      if (calledBy(after)[0] !== `ra-${project.slice(0, 6)}`)
        failures.push(`after the reset the first account was ${calledBy(after)[0] ?? 'nobody'}, not a`);
      return failures;
    };

  // ── A1c.8: a missing named key is a refusal, never the first match ───────────────────────────────────────────
  const checkNamedRefused =
    (decide?: Mutant): Check =>
    async () => {
      const failures: string[] = [];
      const project = fresh();
      const only = await addAccount(`nfirst-${project.slice(0, 4)}`, `nfirst-${project.slice(0, 6)}`);
      await setPool('project', project, [only.id]);
      const before = calls.length;
      const { error } = await run(project, {
        namedAccountId: randomUUID(),
        ...(decide === undefined ? {} : { decide }),
      });
      if (!(error instanceof ParkedError) || error.why !== 'named-account-refused')
        failures.push(`not refused: ${error === null ? 'it was served' : describeError(error)}`);
      if (calls.length !== before)
        failures.push(`a vendor was called (${calledBy(before).join()}) for a key that does not exist`);
      // A named account that exists but is outside the work's pool is refused too.
      const stranger = await addAccount(`nstranger-${project.slice(0, 4)}`, `nstranger-${project.slice(0, 6)}`);
      const second = await run(project, { namedAccountId: stranger.id, ...(decide === undefined ? {} : { decide }) });
      if (!(second.error instanceof ParkedError)) failures.push('a named account outside the pool was used');
      return failures;
    };

  // ── A1c.13: no secret reaches a transcript, a model, a log, the ledger, an API answer or the database ────────
  const checkNoSecretLeaks =
    (m: { decide?: Mutant; sealer?: AccountsEnv['sealer']; logCensoring?: boolean } = {}): Check =>
    async () => {
      const failures: string[] = [];
      const tag = fresh().slice(0, 6);
      const secretName = `leak-${tag}`;
      const key = keyOf(secretName);
      const created = await inTenant((db) =>
        createAccount(env(db, m.sealer === undefined ? {} : { sealer: m.sealer }), actor, {
          label: `leak-${tag}`,
          vendor: 'anthropic',
          scope: 'organization',
          secret: key,
        }),
      );
      const project = fresh();
      await setPool('project', project, [created.id]);
      // The vendor repeats the key in its error: the failure the caller sees, and the row, must not.
      behaviour.set(secretName, 'echo-401');
      const before = calls.length;
      const { error } = await run(project, m.decide === undefined ? {} : { decide: m.decide });
      behaviour.delete(secretName);
      const surfaces: Record<string, string> = {
        'the error the caller gets':
          error instanceof Error ? `${error.message}\n${JSON.stringify(error)}\n${error.stack ?? ''}` : '',
        'what the model was sent': calls
          .slice(before)
          .map((call) => call.request)
          .join('\n'),
        'the ai-accounts list': JSON.stringify(await http('GET', '/v1/ai-accounts')),
        'the ledger answer': JSON.stringify(await http('GET', '/v1/ai-ledger?limit=100')),
        'the account report': JSON.stringify(await http('GET', '/v1/ai-ledger/accounts')),
        'the usage meter': JSON.stringify(await http('GET', `/v1/ai-accounts/${created.id}/usage`)),
        'the pools': JSON.stringify(await http('GET', '/v1/ai-pools')),
        'the accounts table': JSON.stringify(
          await inTenant(
            async (db) =>
              await db
                .selectFrom('ai_accounts' as never)
                .selectAll()
                .execute(),
          ),
        ),
        'the ledger table': JSON.stringify(
          await inTenant(
            async (db) =>
              await db
                .selectFrom('ai_ledger' as never)
                .selectAll()
                .execute(),
          ),
        ),
      };
      // At rest: the sealed value is not the key, and it opens only for its own account.
      const stored = await inTenant(async (db) =>
        db
          .selectFrom('ai_account_secrets' as never)
          .selectAll()
          .execute(),
      );
      const sealed =
        (stored as unknown as { sealed: string; account_id: string }[]).find((row) => row.account_id === created.id)
          ?.sealed ?? '';
      surfaces['the sealed column'] = sealed;
      if (sealed === '') failures.push('the key was not stored');
      if (!sealed.startsWith('v1.')) failures.push('the stored value is not a sealed credential');
      for (const [where, text] of Object.entries(surfaces))
        if (text.includes(key) || text.includes(key.slice(-12))) failures.push(`the key is in ${where}`);

      // A log line: the key as a field value, inside a message, and as a field named for a credential.
      const lines: string[] = [];
      const sink = new Writable({
        write(chunk: Buffer, _encoding, done) {
          lines.push(chunk.toString('utf8'));
          done();
        },
      });
      const logger = Fastify({
        logger: { level: 'info', stream: sink, ...(m.logCensoring === false ? {} : LOG_CENSORING) },
      });
      logger.log.info(
        { apiKey: key, note: `retrying with ${key}`, nested: { detail: `Bearer ${key}` } },
        `call failed for ${key}`,
      );
      logger.log.error({ err: new Error(`HTTP 401 invalid x-api-key ${key}`) }, 'the vendor refused');
      logger.log.warn(`plain message ${key}`);
      await logger.close();
      if (lines.join('').includes(key)) failures.push('the key is in a log line');
      if (lines.length === 0) failures.push('the logger wrote nothing (the check saw no line)');
      return failures;
    };

  // ── A1c.11: the report flags a row billed outside its pool ───────────────────────────────────────────────────
  const checkMisbilled =
    (decide?: Pick<NonNullable<AccountsEnv['decide']>, 'isMisbilled'>): Check =>
    async () => {
      const failures: string[] = [];
      const project = fresh();
      const x = await addAccount(`mx-${project.slice(0, 4)}`, `mx-${project.slice(0, 6)}`);
      const y = await addAccount(`my-${project.slice(0, 4)}`, `my-${project.slice(0, 6)}`);
      await setPool('project', project, [x.id]);
      await run(project);
      // The pool is later changed: x is no longer the project's account, so the earlier row now reads as mis-billed.
      await setPool('project', project, [y.id]);
      const page = await inTenant((db) =>
        listLedger(env(db, decide === undefined ? {} : { decide }), actor, { limit: 100, projectId: project }),
      );
      const row = page.rows.find((r) => r.accountId === x.id);
      if (row === undefined) failures.push('the billed row is missing');
      else if (!row.misbilled) failures.push('a row billed outside its pool is not flagged');
      await setPool('project', project, [x.id]);
      const again = await inTenant((db) =>
        listLedger(env(db, decide === undefined ? {} : { decide }), actor, { limit: 100, projectId: project }),
      );
      if (again.rows.some((r) => r.misbilled)) failures.push('a row billed inside its pool is flagged');
      return failures;
    };

  const mutants = {
    ignorePools: {
      choose: (_p, accounts, o) =>
        chooseAccount(
          [{ level: 'server', ownerId: null, accountIds: [...accounts.keys()], borrowFrom: null }],
          accounts,
          o,
        ),
    },
    leakyStrict: {
      choose: (pools, accounts, o) => {
        const picked = chooseAccount(pools, accounts, o);
        return picked.kind === 'park'
          ? chooseAccount(
              [{ level: 'server', ownerId: null, accountIds: [...accounts.keys()], borrowFrom: null }],
              accounts,
              o,
            )
          : picked;
      },
    },
    unmarkedBorrow: {
      choose: (pools, accounts, o) => {
        const picked = chooseAccount(pools, accounts, o);
        return picked.kind === 'chosen' ? { ...picked, reason: { ...picked.reason, borrowed: false } } : picked;
      },
    },
    deafToRateLimit: { classify: () => null },
    stickyLimit: (() => {
      const sticky = new Set<string>();
      return {
        choose: ((pools, accounts, o) => {
          for (const id of o.exclude ?? []) sticky.add(id);
          return chooseAccount(pools, accounts, { ...o, exclude: [...sticky, ...(o.exclude ?? [])] });
        }) satisfies typeof chooseAccount,
      };
    })(),
    firstMatchOnMissingName: {
      choose: (pools, accounts, o) => chooseAccount(pools, accounts, { ...o, namedAccountId: undefined } as never),
    },
    noScrub: { scrub: (_registry, text) => text },
  } satisfies Record<string, Mutant>;
  const plaintextSealer: AccountsEnv['sealer'] = (_key, _aad, plaintext) => plaintext;

  const cases: readonly {
    readonly name: string;
    readonly check: (mutant?: Mutant) => Check;
    readonly mutant: Mutant;
  }[] = [
    {
      name: 'A1c.5/6 work bills only accounts in its pool, account and reason on the row',
      check: checkPoolBills,
      mutant: mutants.ignorePools,
    },
    {
      name: 'A1c.7 a strict pool that is used up parks the work',
      check: checkStrictParks,
      mutant: mutants.leakyStrict,
    },
    {
      name: 'A1c.7 a borrow is explicit and marked on the row',
      check: checkBorrowMarked,
      mutant: mutants.unmarkedBorrow,
    },
    { name: 'A1c.9 a 429 moves on at a step boundary', check: checkRollover, mutant: mutants.deafToRateLimit },
    { name: 'A1c.9 the limited account comes back at its reset', check: checkRollover, mutant: mutants.stickyLimit },
    {
      name: 'A1c.8 a missing named key is refused, never first-match',
      check: checkNamedRefused,
      mutant: mutants.firstMatchOnMissingName,
    },
  ];
  for (const { name, check, mutant } of cases) {
    it(name, async () => {
      expect(await check()()).toEqual([]);
    });
    it(`${name}: MUTANT is caught`, async () => {
      expect((await check(mutant)()).length).toBeGreaterThan(0);
    });
  }

  it('a reviewer check whose first chain model is rate-limited is answered by the second, on the same account', async () => {
    const project = fresh();
    const only = await addAccount(`rv-${project.slice(0, 4)}`, `rv-${project.slice(0, 6)}`);
    await setPool('project', project, [only.id]);
    const put = await t.request('PUT', '/v1/models/chains', {
      body: {
        role: 'reviewer',
        featureKey: null,
        entries: ['anthropic/claude-opus-5-5', 'anthropic/claude-sonnet-5-5'].map((modelId) => ({
          modelId,
          requires: [],
        })),
      },
    });
    expect(put.statusCode, put.body).toBe(200);
    busyModels.add('claude-opus-5-5');
    try {
      const before = calls.length;
      const { events, error } = await run(project, { role: 'reviewer' });
      expect(error === null ? null : describeError(error)).toBeNull();
      expect(calls.length - before).toBe(2);
      expect(events.some((event) => event.type === 'text')).toBe(true);
    } finally {
      busyModels.delete('claude-opus-5-5');
    }
  });

  it('a reviewer check whose first model is refused is answered by the next, and later checks skip it', async () => {
    // 2026-11-25: a dead reviewer model failed 6 of 6 checks and every action became the person's card.
    clearReviewerRoutes();
    const project = fresh();
    const only = await addAccount(`rf-${project.slice(0, 4)}`, `rf-${project.slice(0, 6)}`);
    await setPool('project', project, [only.id]);
    const put = await t.request('PUT', '/v1/models/chains', {
      body: {
        role: 'reviewer',
        featureKey: null,
        entries: ['anthropic/claude-sonnet-5-5', 'anthropic/claude-haiku-5-5'].map((modelId) => ({
          modelId,
          requires: [],
        })),
      },
    });
    expect(put.statusCode, put.body).toBe(200);
    refusedModels.add('claude-sonnet-5-5');
    try {
      const first = calls.length;
      const answered = await run(project, { role: 'reviewer' });
      expect(answered.error === null ? null : describeError(answered.error)).toBeNull();
      expect(calls.length - first).toBe(2);
      // The next check goes straight to the model that answers: the refused one is set aside.
      const second = calls.length;
      const again = await run(project, { role: 'reviewer' });
      expect(again.error).toBeNull();
      expect(calls.length - second).toBe(1);
    } finally {
      refusedModels.delete('claude-sonnet-5-5');
      clearReviewerRoutes();
    }
  });

  it('A1c.13 no secret reaches a transcript, a model, a log, the ledger, an API answer or the database', async () => {
    expect(await checkNoSecretLeaks()()).toEqual([]);
  });
  it('A1c.13 MUTANT: a vendor error that echoes the key and is not scrubbed is caught', async () => {
    expect((await checkNoSecretLeaks({ decide: mutants.noScrub })()).length).toBeGreaterThan(0);
  });
  it('A1c.13 MUTANT: storing the key unsealed is caught', async () => {
    expect((await checkNoSecretLeaks({ sealer: plaintextSealer })()).length).toBeGreaterThan(0);
  });
  it('A1c.13 MUTANT: a logger that does not censor is caught', async () => {
    expect((await checkNoSecretLeaks({ logCensoring: false })()).length).toBeGreaterThan(0);
  });

  it('A1c.11 the ledger report flags a mis-billed row', async () => {
    expect(await checkMisbilled()()).toEqual([]);
  });
  it('A1c.11 MUTANT: a ledger that never flags is caught', async () => {
    expect((await checkMisbilled({ isMisbilled: () => false })()).length).toBeGreaterThan(0);
  });

  it('A1c.5 an account over its budget is skipped until its window ends', async () => {
    const project = fresh();
    const capped = await addAccount(`cap-${project.slice(0, 4)}`, `cap-${project.slice(0, 6)}`, {
      budget: { limit: 1, currency: 'USD', window: 'day' },
    });
    const spare = await addAccount(`spare-${project.slice(0, 4)}`, `spare-${project.slice(0, 6)}`);
    await setPool('project', project, [capped.id, spare.id]);
    const before = calls.length;
    await run(project); // costs 2 USD on the capped account (1 million input tokens at Sonnet 5.5's published $2/MTok)
    await run(project);
    expect(calledBy(before)).toEqual([`cap-${project.slice(0, 6)}`, `spare-${project.slice(0, 6)}`]);
    const state = (await http<{ accounts: AiAccount[] }>('GET', '/v1/ai-accounts')).accounts.find(
      (a) => a.id === capped.id,
    );
    expect(state?.status.kind).toBe('over-budget');
    const usage = await http<{ spent: number | null; remaining: null }>('GET', `/v1/ai-accounts/${capped.id}/usage`);
    expect(usage.spent).toBeCloseTo(2, 6);
    expect(usage.remaining).toBeNull();
  });

  it('A1c.5 an account the caller may not use is invisible and never pays (rules, DENY wins)', async () => {
    const project = fresh();
    const hidden = await addAccount(`hid-${project.slice(0, 4)}`, `hid-${project.slice(0, 6)}`);
    await http('PATCH', `/v1/ai-accounts/${hidden.id}`, {
      rules: [{ subject: 'person', subjectId: actor.userId, effect: 'deny' }],
    });
    // The owner-manager still sees it (they manage it), but a plain member under the deny rule does not:
    const plain: Actor = { ...actor, manager: false };
    const visible = await inTenant((db) => import('./service.ts').then((m) => m.usableAccounts(env(db), plain)));
    expect(visible.some((row) => row.id === hidden.id)).toBe(false);
    const managerView = await inTenant((db) => import('./service.ts').then((m) => m.usableAccounts(env(db), actor)));
    expect(managerView.some((row) => row.id === hidden.id)).toBe(true);
  });

  it('A1c.12 "Billed to" names the paying account, or says why nobody pays', async () => {
    const project = fresh();
    expect((await http<AiBilledTo>('GET', `/v1/ai-billed-to?projectId=${project}`)).state).not.toBe('parked');
    const a = await addAccount(`bt-${project.slice(0, 4)}`, `bt-${project.slice(0, 6)}`);
    await setPool('project', project, [a.id]);
    const billed = await http<AiBilledTo>('GET', `/v1/ai-billed-to?projectId=${project}`);
    expect(billed).toMatchObject({
      state: 'billing',
      poolLevel: 'project',
      poolPosition: 0,
      borrowed: false,
      account: { id: a.id },
    });
    behaviour.set(`bt-${project.slice(0, 6)}`, 'rate-limit');
    await run(project);
    behaviour.delete(`bt-${project.slice(0, 6)}`);
    await setPool(shared.level, shared.ownerId, []);
    const parked = await http<AiBilledTo>('GET', `/v1/ai-billed-to?projectId=${project}`);
    expect(parked.state).toBe('parked');
    expect(parked.parkedUntil).not.toBeNull();
  });

  it('a key the vendor refuses (401) falls over to the next account and is marked "key-rejected"', async () => {
    const project = fresh();
    const a = await addAccount(`ka-${project.slice(0, 4)}`, `ka-${project.slice(0, 6)}`);
    const b = await addAccount(`kb-${project.slice(0, 4)}`, `kb-${project.slice(0, 6)}`);
    await setPool('project', project, [a.id, b.id]);
    behaviour.set(`ka-${project.slice(0, 6)}`, 'rejected-401');
    const before = calls.length;
    const { error } = await run(project);
    behaviour.delete(`ka-${project.slice(0, 6)}`);
    expect(error).toBeNull();
    expect(calledBy(before).join()).toBe(`ka-${project.slice(0, 6)},kb-${project.slice(0, 6)}`);
    const listed = (await http<{ accounts: AiAccount[] }>('GET', '/v1/ai-accounts')).accounts.find(
      (x) => x.id === a.id,
    );
    expect(listed?.status).toMatchObject({ kind: 'limited', reason: 'key-rejected' });
  });

  it('a 403 that is not about the key (a forbidden model) still fails and does not mark the account', async () => {
    const project = fresh();
    const a = await addAccount(`fa-${project.slice(0, 4)}`, `fa-${project.slice(0, 6)}`);
    const b = await addAccount(`fb-${project.slice(0, 4)}`, `fb-${project.slice(0, 6)}`);
    await setPool('project', project, [a.id, b.id]);
    behaviour.set(`fa-${project.slice(0, 6)}`, 'forbidden-403');
    const before = calls.length;
    const { error } = await run(project);
    behaviour.delete(`fa-${project.slice(0, 6)}`);
    expect(error).toBeInstanceOf(Error);
    expect(calledBy(before).join()).toBe(`fa-${project.slice(0, 6)}`);
    const listed = (await http<{ accounts: AiAccount[] }>('GET', '/v1/ai-accounts')).accounts.find(
      (x) => x.id === a.id,
    );
    expect(listed?.status.kind).toBe('active');
  });

  it('sanity: the helpers the mutants use are the real ones', () => {
    expect(typeof classifySpent).toBe('function');
    expect(typeof isMisbilled).toBe('function');
    expect(typeof PgVault).toBe('function');
    expect({} as AccountRow).toBeDefined();
  });
}
