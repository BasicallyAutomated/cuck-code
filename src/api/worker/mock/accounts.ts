/**
 * AI accounts' mock fragment: accounts and pools kept in memory. The mock honours the contract's one hard rule: a
 * secret goes IN and is never held or answered: it keeps only the hint (the last four characters, when the key is
 * long enough to show any safely). Strict pools, the account the work is billed to and the parked notice are computed
 * with the same pure logic the real server uses (@cuckcode/model-routing).
 */
import { chooseAccount, type AccountRef, type Pool } from '@cuckcode/model-routing';
import type { AiAccount, AiPool, ClaudeSignInProgress, ClaudeWhenOut, accountsApi } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import {
  ACCOUNT_USER,
  ACCOUNTS_ERRORS,
  BILLED_MODEL,
  CLAUDE_ASSIGNMENT,
  CLAUDE_SIGN_IN_FAILED_LINE,
  CLAUDE_SIGN_IN_MOCK_CODE,
  CLAUDE_SIGN_IN_OK_LINE,
  CLAUDE_SIGN_IN_PROJECT_PREFIX,
  CLAUDE_SIGN_OUT_LINE,
  createAccountsMocks,
  POOL_ORDER,
  SEED_ACCOUNTS,
  SEED_POOLS,
} from '../../../mocks/accounts.mock.ts';
import { logParamsOf } from '../backend.ts';
import type { MockFeature, MockFragment } from './context.ts';

const hintOf = (secret: string): string => (secret.length >= 12 ? secret.slice(-4) : '');
const refOf = (account: AiAccount): AccountRef => ({
  id: account.id,
  kind: account.kind,
  label: account.label,
  vendor: account.vendor,
  serves: account.serves,
  status: account.status,
});

export const createAccountsMock: MockFeature<typeof accountsApi> = (mock) => {
  const v = mock.data.endpoints;
  const accounts = new Map<string, AiAccount>(SEED_ACCOUNTS.map((account) => [account.id, account]));
  const pools = new Map<string, AiPool>();
  const poolKey = (level: string, ownerId: string | null) => `${level}\u0000${ownerId ?? ''}`;
  /** A project's Claude account (project id → account id), for the one mock person. */
  const claude = new Map<string, string>(
    CLAUDE_ASSIGNMENT.account === null ? [] : [[CLAUDE_ASSIGNMENT.projectId, CLAUDE_ASSIGNMENT.account.id]],
  );
  /** The projects the mock knows (the code mock's sample project): any other id is `not_found`, as on the server. */
  const knownProject = (projectId: string): boolean => projectId === CLAUDE_ASSIGNMENT.projectId;
  /** The one mock person's app default Claude account (A4e.5): none until they set one. */
  let claudeDefault: string | null = null;
  /** Projects whose sessions the person keeps on this app's agent (A4e.5, 2026-11-20). */
  const offSessions = new Set<string>();
  /** What each project does when its Claude account runs out (absent: stop). */
  const whenOut = new Map<string, ClaudeWhenOut>();
  /** Each sign-in terminal's progress (terminal id → what it shows): opened waiting for a code. */
  const signIns = new Map<string, ClaudeSignInProgress>();
  const refOfClaude = (account: AiAccount | undefined) =>
    account === undefined ? null : { id: account.id, label: account.label, kind: account.kind };
  /** The project's own account, else the app default when set, else none: the server's strict rule. */
  const assignmentOf = (projectId: string) => {
    if (!knownProject(projectId)) throw new ApiFailure(ACCOUNTS_ERRORS.projectNotFound.error);
    const useForSessions = !offSessions.has(projectId);
    const out = whenOut.get(projectId) ?? 'stop';
    const sessionsOf = (account: unknown): 'claude-code' | 'agent' =>
      account !== null && useForSessions ? 'claude-code' : 'agent';
    const own = refOfClaude(accounts.get(claude.get(projectId) ?? ''));
    if (own !== null)
      return {
        projectId,
        account: own,
        source: 'project' as const,
        useForSessions,
        whenOut: out,
        sessions: sessionsOf(own),
      };
    const fallback = refOfClaude(accounts.get(claudeDefault ?? ''));
    return {
      projectId,
      account: fallback,
      source: fallback === null ? null : ('default' as const),
      useForSessions,
      whenOut: out,
      sessions: sessionsOf(fallback),
    };
  };
  /** A subscription, or the person's own Anthropic key (A4e.5); never an organisation's or another vendor's. */
  const isClaudeChoice = (account: AiAccount): boolean =>
    account.kind === 'claude-subscription' || (account.vendor === 'anthropic' && account.scope === 'person');
  for (const pool of SEED_POOLS) pools.set(poolKey(pool.level, pool.ownerId), pool);
  const fail = (variant: {
    readonly error: { readonly error: ConstructorParameters<typeof ApiFailure>[0] };
  }): never => {
    throw new ApiFailure(variant.error.error);
  };
  const notFound = (): never => {
    throw new ApiFailure(ACCOUNTS_ERRORS.notFound.error);
  };

  return {
    listAiAccounts: (params, ctx) =>
      mock.query('listAiAccounts', undefined, logParamsOf(params), ctx, v.listAiAccounts, (mode) =>
        mode === 'empty' ? v.listAiAccounts.empty : { accounts: [...accounts.values()] },
      ),
    // The secret is never logged: only that there was one.
    createAiAccount: ({ body }, ctx) =>
      mock.mutation('createAiAccount', { vendor: body.vendor, scope: body.scope }, ctx, v.createAiAccount, () => {
        const kind = body.kind ?? 'api-key';
        // A Claude subscription holds no secret (it signs in through Claude Code); a key account needs one.
        const secret = body.secret ?? '';
        if (body.label.trim() === '' || (kind === 'api-key' ? secret === '' : body.secret !== undefined)) {
          return fail(v.createAiAccount);
        }
        const account: AiAccount = {
          id: mock.newId(),
          label: body.label.trim(),
          kind,
          vendor: body.vendor,
          scope: body.scope,
          ownerUserId: body.scope === 'person' ? ACCOUNT_USER : null,
          secretHint: hintOf(secret),
          baseUrl: body.baseUrl ?? null,
          serves: body.serves ?? [],
          status: { kind: 'active' },
          budget: body.budget ?? null,
          rules: [],
          createdAt: mock.iso(),
        };
        accounts.set(account.id, account);
        return account;
      }),
    updateAiAccount: ({ path, body }, ctx) =>
      mock.mutation(
        'updateAiAccount',
        { accountId: path.accountId, replacesKey: body.secret !== undefined },
        ctx,
        v.updateAiAccount,
        () => {
          const current = accounts.get(path.accountId);
          if (current === undefined) return notFound();
          const next: AiAccount = {
            ...current,
            ...(body.label === undefined ? {} : { label: body.label }),
            ...(body.secret === undefined ? {} : { secretHint: hintOf(body.secret) }),
            ...(body.budget === undefined ? {} : { budget: body.budget }),
            ...(body.serves === undefined ? {} : { serves: body.serves }),
            ...(body.rules === undefined ? {} : { rules: body.rules }),
            ...(body.revoked === true ? { status: { kind: 'revoked' as const }, secretHint: '' } : {}),
            ...(body.revoked === false && current.status.kind === 'revoked'
              ? { status: { kind: 'active' as const } }
              : {}),
          };
          accounts.set(next.id, next);
          return next;
        },
      ),
    deleteAiAccount: ({ path }, ctx) =>
      mock.mutation('deleteAiAccount', { accountId: path.accountId }, ctx, v.deleteAiAccount, () => {
        if (!accounts.delete(path.accountId)) return notFound();
        if (claudeDefault === path.accountId) claudeDefault = null;
        for (const [projectId, accountId] of claude) if (accountId === path.accountId) claude.delete(projectId);
        for (const [key, pool] of pools) {
          pools.set(key, { ...pool, accountIds: pool.accountIds.filter((accountId) => accountId !== path.accountId) });
        }
        return { id: path.accountId };
      }),
    getAiAccountUsage: (params, ctx) =>
      mock.query('getAiAccountUsage', undefined, logParamsOf(params), ctx, v.getAiAccountUsage, (mode) => {
        if (!accounts.has(params.path.accountId)) return notFound();
        const base = mode === 'empty' ? v.getAiAccountUsage.empty : v.getAiAccountUsage.populated;
        const account = accounts.get(params.path.accountId);
        return { ...base, accountId: params.path.accountId, budget: account?.budget ?? null };
      }),
    // "Check now": the mock's keys always answer, so a "key refused" hold is lifted (never a real call), and a billing
    // hold is lifted on the person's word, as the engine does (the reply's Resume account calls it too).
    checkAiAccountKey: ({ path }, ctx) =>
      mock.mutation('checkAiAccountKey', { accountId: path.accountId }, ctx, v.checkAiAccountKey, () => {
        const current = accounts.get(path.accountId);
        if (current?.kind !== 'api-key') return notFound();
        const held =
          current.status.kind === 'limited' &&
          (current.status.reason === 'key-rejected' || current.status.reason === 'billing');
        const account: AiAccount = held ? { ...current, status: { kind: 'active' } } : current;
        accounts.set(account.id, account);
        const answered = v.checkAiAccountKey.success.check;
        return { account, check: { ...answered, at: mock.iso() }, cleared: held };
      }),
    listAiPools: (params, ctx) =>
      mock.query('listAiPools', undefined, logParamsOf(params), ctx, v.listAiPools, (mode) =>
        mode === 'empty' ? v.listAiPools.empty : { pools: [...pools.values()] },
      ),
    setAiPool: ({ body }, ctx) =>
      mock.mutation('setAiPool', { level: body.level, accounts: body.accountIds.length }, ctx, v.setAiPool, () => {
        if (body.accountIds.some((accountId) => !accounts.has(accountId))) return fail(v.setAiPool);
        pools.set(poolKey(body.level, body.ownerId), body);
        return body;
      }),
    getAiBilledTo: (params, ctx) =>
      mock.query('getAiBilledTo', undefined, logParamsOf(params), ctx, v.getAiBilledTo, (mode) => {
        if (mode === 'empty') return v.getAiBilledTo.empty;
        const projectId = params.query.projectId ?? null;
        const ordered: Pool[] = POOL_ORDER.flatMap((level) =>
          [...pools.values()].filter(
            (pool) => pool.level === level && (level !== POOL_ORDER[0] || pool.ownerId === projectId),
          ),
        ).map((pool) => ({
          level: pool.level,
          ownerId: pool.ownerId,
          accountIds: pool.accountIds,
          borrowFrom: pool.borrowFrom,
        }));
        const refs = new Map([...accounts.values()].map((account) => [account.id, refOf(account)]));
        const choice = chooseAccount(ordered, refs, { modelId: BILLED_MODEL, now: new Date(mock.now()).toISOString() });
        if (choice.kind === 'chosen') {
          return {
            projectId,
            account: { id: choice.account.id, label: choice.account.label, vendor: choice.account.vendor },
            poolLevel: POOL_ORDER.find((level) => level === choice.reason.poolLevel) ?? null,
            poolPosition: choice.reason.poolPosition,
            borrowed: choice.reason.borrowed,
            state: 'billing' as const,
            parkedUntil: null,
          };
        }
        return {
          projectId,
          account: null,
          poolLevel: null,
          poolPosition: null,
          borrowed: false,
          state:
            choice.kind === 'park' && choice.reason !== 'no-account' ? ('parked' as const) : ('unassigned' as const),
          parkedUntil: choice.kind === 'park' ? choice.until : null,
        };
      }),
    getClaudeAccount: (params, ctx) =>
      mock.query('getClaudeAccount', undefined, logParamsOf(params), ctx, v.getClaudeAccount, (mode) =>
        mode === 'empty'
          ? { ...v.getClaudeAccount.empty, projectId: params.path.projectId }
          : assignmentOf(params.path.projectId),
      ),
    setClaudeAccount: ({ path, body }, ctx) =>
      mock.mutation(
        'setClaudeAccount',
        { projectId: path.projectId, clears: body.accountId === null },
        ctx,
        v.setClaudeAccount,
        () => {
          if (!knownProject(path.projectId)) throw new ApiFailure(ACCOUNTS_ERRORS.projectNotFound.error);
          if (body.accountId === null) {
            claude.delete(path.projectId);
            return assignmentOf(path.projectId);
          }
          const account = accounts.get(body.accountId);
          if (account === undefined) return notFound();
          if (!isClaudeChoice(account)) return fail(v.setClaudeAccount);
          claude.set(path.projectId, account.id);
          return assignmentOf(path.projectId);
        },
      ),
    getClaudeSignIn: (params, ctx) =>
      mock.query('getClaudeSignIn', undefined, logParamsOf(params), ctx, v.getClaudeSignIn, (mode) => {
        const account = accounts.get(params.path.accountId);
        if (account === undefined) return notFound();
        if (account.kind === 'api-key')
          return {
            accountId: account.id,
            state: 'api-key' as const,
            claudeCodeVersion: null,
            signInCommand: null,
            configFolder: null,
          };
        const variant = mode === 'empty' ? v.getClaudeSignIn.empty : v.getClaudeSignIn.populated;
        return { ...variant, accountId: account.id };
      }),
    openClaudeKey: ({ path }, ctx) =>
      mock.mutation('openClaudeKey', { projectId: path.projectId }, ctx, v.openClaudeKey, () => {
        const account = accounts.get(assignmentOf(path.projectId).account?.id ?? '');
        if (account?.kind !== 'api-key') return fail(v.openClaudeKey);
        return { ...v.openClaudeKey.success, projectId: path.projectId, accountId: account.id, label: account.label };
      }),
    getClaudeDefault: (params, ctx) =>
      mock.query('getClaudeDefault', undefined, logParamsOf(params), ctx, v.getClaudeDefault, (mode) =>
        mode === 'empty' ? v.getClaudeDefault.empty : { account: refOfClaude(accounts.get(claudeDefault ?? '')) },
      ),
    setClaudeDefault: ({ body }, ctx) =>
      mock.mutation('setClaudeDefault', { clears: body.accountId === null }, ctx, v.setClaudeDefault, () => {
        if (body.accountId === null) {
          claudeDefault = null;
          return { account: null };
        }
        const account = accounts.get(body.accountId);
        if (account === undefined) return notFound();
        if (!isClaudeChoice(account)) return fail(v.setClaudeDefault);
        claudeDefault = account.id;
        return { account: refOfClaude(account) };
      }),
    setClaudeSessions: ({ path, body }, ctx) =>
      mock.mutation(
        'setClaudeSessions',
        { projectId: path.projectId, useForSessions: body.useForSessions, whenOut: body.whenOut },
        ctx,
        v.setClaudeSessions,
        () => {
          if (!knownProject(path.projectId)) throw new ApiFailure(ACCOUNTS_ERRORS.projectNotFound.error);
          if (body.useForSessions === true) offSessions.delete(path.projectId);
          else if (body.useForSessions === false) offSessions.add(path.projectId);
          if (body.whenOut !== undefined) whenOut.set(path.projectId, body.whenOut);
          return assignmentOf(path.projectId);
        },
      ),
    getClaudeLaunch: (params, ctx) =>
      mock.query('getClaudeLaunch', undefined, logParamsOf(params), ctx, v.getClaudeLaunch, (mode) => {
        if (!knownProject(params.path.projectId)) throw new ApiFailure(ACCOUNTS_ERRORS.projectNotFound.error);
        return mode === 'empty' ? v.getClaudeLaunch.empty : v.getClaudeLaunch.populated;
      }),
    getClaudeCode: (params, ctx) =>
      mock.query('getClaudeCode', undefined, logParamsOf(params), ctx, v.getClaudeCode, (mode) =>
        mode === 'empty' ? v.getClaudeCode.empty : v.getClaudeCode.populated,
      ),
    openClaudeSignInTerminal: ({ path, body }, ctx) =>
      mock.mutation('openClaudeSignInTerminal', { action: body.action }, ctx, v.openClaudeSignInTerminal, () => {
        const account = accounts.get(path.accountId);
        if (account === undefined) return notFound();
        if (account.kind !== 'claude-subscription') return fail(v.openClaudeSignInTerminal);
        const terminal = {
          ...v.openClaudeSignInTerminal.success,
          projectId: `${CLAUDE_SIGN_IN_PROJECT_PREFIX}${account.id}`,
          cols: body.cols,
          rows: body.rows,
        };
        const shown = v.getClaudeSignInProgress.populated;
        signIns.set(terminal.id, {
          ...shown,
          terminalId: terminal.id,
          accountId: account.id,
          action: body.action,
          ...(body.action === 'sign-out'
            ? { stage: 'signed-out', url: null, promptSeen: false, lines: [CLAUDE_SIGN_OUT_LINE] }
            : {}),
        });
        return terminal;
      }),
    getClaudeSignInProgress: (params, ctx) =>
      mock.query('getClaudeSignInProgress', undefined, logParamsOf(params), ctx, v.getClaudeSignInProgress, (mode) => {
        if (!accounts.has(params.path.accountId)) return notFound();
        const held = signIns.get(params.path.terminalId);
        if (mode === 'empty') return v.getClaudeSignInProgress.empty;
        return held?.accountId === params.path.accountId ? held : v.getClaudeSignInProgress.populated;
      }),
    sendClaudeSignInCode: ({ path, body }, ctx) =>
      // The code itself is never logged, here as on the server.
      mock.mutation('sendClaudeSignInCode', null, ctx, v.sendClaudeSignInCode, () => {
        if (!accounts.has(path.accountId)) return notFound();
        const held = signIns.get(path.terminalId) ?? {
          ...v.getClaudeSignInProgress.populated,
          terminalId: path.terminalId,
          accountId: path.accountId,
        };
        if (held.accountId !== path.accountId) return notFound();
        if (held.stage !== 'waiting-for-code') return fail(v.sendClaudeSignInCode);
        const right = body.code.trim() === CLAUDE_SIGN_IN_MOCK_CODE;
        const next: ClaudeSignInProgress = right
          ? { ...held, stage: 'signed-in', lines: [CLAUDE_SIGN_IN_OK_LINE], exited: true, exitCode: 0 }
          : { ...held, stage: 'failed', lines: [CLAUDE_SIGN_IN_FAILED_LINE], exited: true, exitCode: 1 };
        signIns.set(path.terminalId, next);
        return next;
      }),
    closeClaudeSignInTerminal: ({ path }, ctx) =>
      mock.mutation('closeClaudeSignInTerminal', null, ctx, v.closeClaudeSignInTerminal, () => ({
        ...v.closeClaudeSignInTerminal.success,
        id: path.terminalId,
        projectId: `${CLAUDE_SIGN_IN_PROJECT_PREFIX}${path.accountId}`,
      })),
    getClaudeRollover: (params, ctx) =>
      mock.query(
        'getClaudeRollover',
        undefined,
        logParamsOf(params),
        ctx,
        v.getClaudeRollover,
        () => v.getClaudeRollover.populated,
      ),
  };
};

export const accountsMockFragment: MockFragment<typeof accountsApi> = {
  data: createAccountsMocks,
  handlers: createAccountsMock,
};
