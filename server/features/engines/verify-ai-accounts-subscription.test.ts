/**
 * verify-ai-accounts, subscription half (A4e.5, A4e.8; A4e.6's stub): the proof that a project assigned Claude account
 * X runs ONLY as X, that a project with no Claude account is refused and never falls back, that two accounts' runs
 * never see each other's config folder or any credential of the host's, that no secret reaches a transcript, an error,
 * the ledger or an API answer, and that subscription rollover answers "not available". The app default (A4e.5,
 * 2026-11-17) is used ONLY for a project with no account of its own and ONLY when
 * the person set it; a project with neither is still refused. An API-key Claude account's key reaches only the child's
 * environment: never another project's run, a transcript, the ledger, an API answer, the server's log or the database
 * in the clear. The REAL server, tenancy and database, scripted stand-in binaries, no vendor key (./testing). The
 * API-key half is accounts/verify-ai-accounts.
 *
 * Every check returns its failures and runs on the real code (none) and under a MUTANT (some). Both dialects (L.9):
 * local mode on SQLite has one person, so the check that another person's subscription cannot be assigned runs on
 * The old hosted database only.
 */
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  AiAccount,
  ClaudeAccountAssignment,
  ClaudeDefaultAccount,
  ClaudeRolloverStatus,
} from '../../../src/api/contract/index.ts';
import { claudeDefaultRules, resetClaudeDefaultRules } from '../accounts/claude.ts';
import { accountFolders, CREDENTIAL_VARIABLES, EngineRefused, type EngineSignInPort } from './sign-in.ts';
import { engineAccountFor } from './accounts.ts';
import { NO_ROLLOVER, type SubscriptionRolloverPort } from './rollover.ts';
import { drive, type Seams } from './testing/drive.ts';
import { makeWorld, shapelessKey, type World } from './testing/world.ts';

const describeError = (error: unknown): string => (error instanceof Error ? error.message : JSON.stringify(error));

type Check = (seams?: Seams) => Promise<string[]>;
interface Seen {
  readonly variables: readonly string[];
  readonly configDir: string | null;
  readonly home: string | null;
  readonly signedInAs: string | null;
}

describe(`verify-ai-accounts (subscription half)`, () => {
  verifySubscriptions();
});

function verifySubscriptions(): void {
  let w: World;
  const logFile = join(tmpdir(), `verify-ai-accounts-${String(process.pid)}-${String(Date.now())}.log`);
  beforeAll(async () => {
    // The server logs everything it would (trace) to a file the key checks read.
    w = await makeWorld({ LOG_LEVEL: 'trace', LOG_FILE: logFile });
  }, 120_000);
  afterAll(async () => {
    await w.close();
    await rm(logFile, { force: true });
  });

  const folder = (accountId: string) => accountFolders(w.accountsRoot, w.actor.orgId, accountId);
  const seenIn = async (accountId: string): Promise<Seen | null> => {
    const file = join(folder(accountId).config, 'seen.json');
    return existsSync(file) ? (JSON.parse(await readFile(file, 'utf8')) as Seen) : null;
  };
  const forgetIds: string[] = [];
  const forget = () =>
    Promise.all([w.x.id, w.y.id, ...forgetIds].map((id) => rm(join(folder(id).config, 'seen.json'), { force: true })));
  const setDefault = async (accountId: string | null): Promise<void> => {
    const answer = await w.http<ClaudeDefaultAccount>(w.alice, 'PUT', '/v1/ai-claude-default', { accountId });
    if (answer.status !== 200) throw new Error(`PUT /v1/ai-claude-default: ${String(answer.status)} ${answer.raw}`);
  };
  const assignmentOf = async (projectId: string) =>
    (await w.http<ClaudeAccountAssignment>(w.alice, 'GET', `/v1/ai-claude-accounts/${projectId}`)).json;

  // ── a project assigned X runs only as X ───────────────────────────────────────────────────────────────────────
  const checkRunsAsAssigned: Check = async (seams) => {
    const failures: string[] = [];
    for (const [project, own, other] of [
      [w.projects.p1, w.x, w.y],
      [w.projects.p2, w.y, w.x],
    ] as const) {
      await forget();
      const run = await drive(w, 'claude-code', project, ['who am I'], seams === undefined ? {} : { seams });
      if (run.error !== null) failures.push(`${own.label}'s project did not start: ${describeError(run.error)}`);
      const seen = await seenIn(own.id);
      if (seen?.signedInAs !== own.label)
        failures.push(`${own.label}'s project ran as ${seen?.signedInAs ?? 'nobody'}`);
      if ((await seenIn(other.id)) !== null) failures.push(`${own.label}'s project ran in ${other.label}'s folder`);
      if (!run.texts.includes(`(as ${own.label})`)) failures.push(`${own.label}'s transcript says another account`);
    }
    return failures;
  };

  // ── a project with no Claude account is refused, never falls back ─────────────────────────────────────────────
  const checkUnassignedRefused: Check = async (seams) => {
    const failures: string[] = [];
    await forget();
    const run = await drive(w, 'claude-code', w.projects.p3, ['hello'], seams === undefined ? {} : { seams });
    if (!(run.error instanceof EngineRefused) || run.error.reason !== 'no-account')
      failures.push(
        `an unassigned project was not refused (${run.error === null ? 'it ran' : describeError(run.error)})`,
      );
    if ((await seenIn(w.x.id)) !== null || (await seenIn(w.y.id)) !== null)
      failures.push('an unassigned project started Claude Code under one of the person’s accounts');
    const rows = await sql<{
      n: string | number;
    }>`select count(*) as n from ai_ledger where project_id = ${w.projects.p3}`.execute(w.t.handle.db);
    if (Number(rows.rows[0]?.n) !== 0) failures.push('an unassigned project put a cost on the ledger');
    const answer = await w.http<ClaudeAccountAssignment>(w.alice, 'GET', `/v1/ai-claude-accounts/${w.projects.p3}`);
    if (answer.json.account !== null) failures.push('"Billed to" names an account for an unassigned project');
    return failures;
  };

  // ── two accounts' runs never see each other's folder, nor any credential of the host's ────────────────────────
  const planted: NodeJS.ProcessEnv = {
    ...process.env,
    ANTHROPIC_API_KEY: 'planted-host-key-0000000000',
    CLAUDE_CODE_OAUTH_TOKEN: 'planted-host-token-000000000',
    CLAUDE_CONFIG_DIR: '/planted/shared/config',
    DATABASE_URL: 'postgres://planted',
    SERVER_SECRET: 'planted-server-secret',
  };
  const checkIsolated: Check = async (seams) => {
    const failures: string[] = [];
    await forget();
    const all = { hostEnv: planted, ...seams };
    await drive(w, 'claude-code', w.projects.p1, ['one'], { seams: all });
    await drive(w, 'claude-code', w.projects.p2, ['two'], { seams: all });
    const seenX = await seenIn(w.x.id);
    const seenY = await seenIn(w.y.id);
    if (seenX === null || seenY === null) return [...failures, 'a run left no record in its own folder'];
    for (const [seen, id, label] of [
      [seenX, w.x.id, 'X'],
      [seenY, w.y.id, 'Y'],
    ] as const) {
      const own = folder(id);
      if (seen.configDir !== own.config) failures.push(`${label} ran with config folder ${String(seen.configDir)}`);
      if (seen.home !== own.home) failures.push(`${label} ran with home ${String(seen.home)}`);
      for (const name of [
        ...CREDENTIAL_VARIABLES.filter((n) => n !== 'CLAUDE_CONFIG_DIR'),
        'DATABASE_URL',
        'SERVER_SECRET',
      ])
        if (seen.variables.includes(name)) failures.push(`${label} saw the host's ${name}`);
      const mode = (await stat(own.config)).mode & 0o777;
      if (mode !== 0o700) failures.push(`${label}'s config folder is ${mode.toString(8)}, not 700`);
    }
    if (seenX.configDir !== null && seenY.configDir !== null) {
      const between = relative(seenX.configDir, seenY.configDir);
      if (seenX.configDir === seenY.configDir || !between.startsWith('..'))
        failures.push('the two accounts share or nest a config folder');
    }
    if (seenX.signedInAs === seenY.signedInAs) failures.push('the two accounts ran signed in as the same account');
    return failures;
  };

  // ── no secret reaches a transcript, an error, the ledger or an API answer ─────────────────────────────────────
  const checkNoSecret: Check = async (seams) => {
    const failures: string[] = [];
    const extra = seams === undefined ? {} : { seams };
    const claude = await drive(w, 'claude-code', w.projects.p1, ['LEAK'], extra);
    const opencode = await drive(w, 'opencode', w.projects.p4, ['LEAK'], extra);
    if (claude.summary?.state !== 'failed' || opencode.summary?.state !== 'failed')
      failures.push('a leaking run did not end as failed (the check saw nothing)');
    const ledger = await sql<Record<string, unknown>>`select * from ai_ledger`.execute(w.t.handle.db);
    const answers = await Promise.all(
      ['/v1/ai-accounts', `/v1/ai-claude-accounts/${w.projects.p1}`, '/v1/ai-ledger?limit=100'].map(
        async (url) => (await w.http(w.alice, 'GET', url)).raw,
      ),
    );
    const places: Record<string, string> = {
      'the Claude Code transcript': claude.texts,
      'the Claude Code error': claude.summary?.error ?? '',
      'the OpenCode transcript': opencode.texts,
      'the OpenCode error': opencode.summary?.error ?? '',
      'the cards': JSON.stringify([...claude.cards, ...opencode.cards]),
      'the ledger': JSON.stringify(ledger.rows),
      'an API answer': answers.join('\n'),
    };
    for (const [where, text] of Object.entries(places)) {
      if (text.includes(w.secrets.x)) failures.push(`the subscription's sign-in reached ${where}`);
      if (text.includes(w.secrets.key)) failures.push(`the API key reached ${where}`);
    }
    return failures;
  };

  // ── rollover is a stub that is never available ────────────────────────────────────────────────────────────────
  const checkRollover = async (port: SubscriptionRolloverPort): Promise<string[]> => {
    const failures: string[] = [];
    const answer = await w.http<ClaudeRolloverStatus>(w.alice, 'GET', '/v1/ai-claude-rollover');
    // Compared through sets: a later implementation (or this check's mutant) may answer anything.
    const unavailable = new Set<string>(['not_available']);
    if (answer.status !== 200 || !unavailable.has(answer.json.state)) failures.push('the API offers rollover');
    if (!unavailable.has(port.status().state)) failures.push('the engines offer rollover');
    const decision = port.onLimit(w.x.id, null);
    if (!new Set<string>(['park']).has(decision.action) || decision.accountId !== w.x.id)
      failures.push('a spent subscription moved its work');
    return failures;
  };

  // ── the app default: used only for a project with no account of its own, and only when set ─────────────────────
  const checkDefaultOnlyWhenSet = async (seams?: Seams): Promise<string[]> => {
    const failures: string[] = [];
    const extra = seams === undefined ? {} : { seams };
    const refused = async (when: string): Promise<void> => {
      await forget();
      const run = await drive(w, 'claude-code', w.projects.p3, ['hello'], extra);
      if (!(run.error instanceof EngineRefused) || run.error.reason !== 'no-account')
        failures.push(`${when}: a project with no account and no default was not refused`);
      if ((await seenIn(w.x.id)) !== null || (await seenIn(w.y.id)) !== null)
        failures.push(`${when}: a project with no account and no default started Claude Code`);
      const answer = await assignmentOf(w.projects.p3);
      if (answer.account !== null || answer.source !== null) failures.push(`${when}: "Billed to" names an account`);
    };
    await setDefault(null);
    await refused('no default set');
    try {
      await setDefault(w.y.id);
      // The unassigned project runs as the default, in the default's own folder.
      await forget();
      const onDefault = await drive(w, 'claude-code', w.projects.p3, ['who am I'], extra);
      if (onDefault.error !== null) failures.push(`the default did not start: ${describeError(onDefault.error)}`);
      if ((await seenIn(w.y.id))?.signedInAs !== w.y.label)
        failures.push('the unassigned project did not run as the default');
      if ((await seenIn(w.x.id)) !== null) failures.push('the unassigned project ran in another account’s folder');
      const p3 = await assignmentOf(w.projects.p3);
      if (p3.account?.id !== w.y.id || p3.source !== 'default') failures.push('"Billed to" does not name the default');
      // A project with its own account keeps it: the default never applies over it.
      await forget();
      await drive(w, 'claude-code', w.projects.p1, ['who am I'], extra);
      if ((await seenIn(w.x.id))?.signedInAs !== w.x.label)
        failures.push('the default replaced a project’s own account');
      if ((await seenIn(w.y.id)) !== null) failures.push('a project with its own account ran in the default’s folder');
      const p1 = await assignmentOf(w.projects.p1);
      if (p1.account?.id !== w.x.id || p1.source !== 'project')
        failures.push('the default is shown over a project’s own');
    } finally {
      await setDefault(null);
    }
    // Cleared: refused again, nothing remembered.
    await refused('default cleared');
    return failures;
  };

  // ── an API-key Claude account's key reaches only that run's environment ─────────────────────────────────────────
  const checkKeyOnlyInChild = async (key: AiAccount, secret: string, seams?: Seams): Promise<string[]> => {
    const failures: string[] = [];
    const extra = seams === undefined ? {} : { seams };
    await setDefault(key.id);
    try {
      await forget();
      const onKey = await drive(w, 'claude-code', w.projects.p3, ['who am I'], extra);
      if (onKey.error !== null) failures.push(`the key account did not start: ${describeError(onKey.error)}`);
      const seenKey = await seenIn(key.id);
      if (seenKey?.signedInAs !== 'api-key' || !seenKey.variables.includes('ANTHROPIC_API_KEY'))
        failures.push('the key account’s run did not get its key');
      if (seenKey !== null && seenKey.configDir !== folder(key.id).config)
        failures.push('the key account ran outside its own folder');
      // Another project's run (a subscription) never gets it.
      const other = await drive(w, 'claude-code', w.projects.p1, ['who am I'], extra);
      const seenX = await seenIn(w.x.id);
      if (seenX === null || seenX.variables.includes('ANTHROPIC_API_KEY') || seenX.signedInAs !== w.x.label)
        failures.push('another project’s run got the key');
      const ledger = await sql<Record<string, unknown>>`select * from ai_ledger`.execute(w.t.handle.db);
      const answers = await Promise.all(
        ['/v1/ai-accounts', `/v1/ai-claude-accounts/${w.projects.p3}`, '/v1/ai-claude-default'].map(
          async (url) => (await w.http(w.alice, 'GET', url)).raw,
        ),
      );
      // Give the log stream a moment to reach the file.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const database = await Promise.all(
        [w.t.url.replace(/^sqlite:/, ''), `${w.t.url.replace(/^sqlite:/, '')}-wal`].map((file) =>
          existsSync(file) ? readFile(file) : Promise.resolve(Buffer.alloc(0)),
        ),
      );
      const places: Record<string, string> = {
        'a transcript': onKey.texts + other.texts,
        'the cards': JSON.stringify([...onKey.cards, ...other.cards]),
        'the ledger': JSON.stringify(ledger.rows),
        'an API answer': answers.join('\n'),
        'the server’s log': existsSync(logFile) ? await readFile(logFile, 'utf8') : '',
        'another account’s folder': JSON.stringify(seenX),
      };
      for (const [where, text] of Object.entries(places))
        if (text.includes(secret)) failures.push(`the key reached ${where}`);
      if (database.some((bytes) => bytes.includes(secret))) failures.push('the key is in the database in the clear');
    } finally {
      await setDefault(null);
    }
    return failures;
  };

  // ── mutants ───────────────────────────────────────────────────────────────────────────────────────────────────
  /** "First match": a run takes the person's first Claude account whatever the project says (the old silent fallback). */
  const firstMatch: Seams = {
    chooseAccount: () => Promise.resolve({ accountId: w.x.id, billed: false }),
  };
  /** Falls back to the person's first Claude account when the project has none. */
  const fallback: Seams = {
    chooseAccount: async (env, actor, engine, projectId) => {
      try {
        return await engineAccountFor(env, actor, engine, projectId);
      } catch {
        return { accountId: w.x.id, billed: false };
      }
    },
  };
  /** Every subscription signs in through one shared folder. */
  const sharedFolder: Seams = {
    signIns: (base: EngineSignInPort): EngineSignInPort => ({
      async signIn(accountId, engine) {
        const signIn = await base.signIn(accountId, engine);
        if (signIn.kind !== 'claude-config') return signIn;
        const shared = folder(w.x.id);
        return { ...signIn, configDir: shared.config, homeDir: shared.home };
      },
    }),
  };
  /** The engine inherits the host's environment. */
  const inheritEnv: Seams = {
    adapter: {
      spawn: (command: string, args: readonly string[], options: SpawnOptions): ChildProcess =>
        spawn(command, [...args], { ...options, env: { ...planted, ...options.env } }),
    },
  };
  /** Nothing is redacted. */
  const noRedaction: Seams = { adapter: { redact: () => (text) => text } };
  /** A rollover that moves to another account. */
  const movingRollover: SubscriptionRolloverPort = {
    status: () => ({ state: 'available' }) as unknown as ClaudeRolloverStatus,
    onLimit: (_accountId, until) => ({ action: 'park', accountId: w.y.id, until, status: NO_ROLLOVER.status() }),
  };

  it('a project assigned X runs only as X', async () => {
    expect(await checkRunsAsAssigned()).toEqual([]);
    expect((await checkRunsAsAssigned(firstMatch)).length).toBeGreaterThan(0);
  }, 90_000);
  it('a project with no Claude account is refused and never falls back', async () => {
    expect(await checkUnassignedRefused()).toEqual([]);
    expect((await checkUnassignedRefused(fallback)).length).toBeGreaterThan(0);
  }, 90_000);
  it('two accounts never see each other’s config folder or the host’s credentials', async () => {
    expect(await checkIsolated()).toEqual([]);
    expect((await checkIsolated(sharedFolder)).length).toBeGreaterThan(0);
    expect((await checkIsolated(inheritEnv)).length).toBeGreaterThan(0);
  }, 120_000);
  it('no secret reaches a transcript, an error, the ledger or an API answer', async () => {
    expect(await checkNoSecret()).toEqual([]);
    expect((await checkNoSecret(noRedaction)).length).toBeGreaterThan(0);
  }, 90_000);
  it('another person’s subscription cannot be assigned, and OpenCode never runs on a subscription', async () => {
    // Local mode has no other person (and so no `z`): that half is the old hosted database's.
    const key = await w.http(w.alice, 'PUT', `/v1/ai-claude-accounts/${w.projects.p3}`, { accountId: w.key.id });
    expect(key.status).toBe(400);
    const withSecret = await w.http(w.alice, 'POST', '/v1/ai-accounts', {
      label: 'held',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'person',
      secret: 'a-token-we-must-never-hold',
    });
    expect(withSecret.status).toBe(400);
    const shared = await w.http(w.alice, 'POST', '/v1/ai-accounts', {
      label: 'shared',
      kind: 'claude-subscription',
      vendor: 'anthropic',
      scope: 'organization',
    });
    expect(shared.status).toBe(400);
    const run = await drive(w, 'opencode', w.projects.p1, ['hello'], {
      seams: { chooseAccount: () => Promise.resolve({ accountId: w.x.id, billed: false }) },
    });
    expect(run.error).toBeInstanceOf(EngineRefused);
    expect((run.error as EngineRefused).reason).toBe('wrong-kind');
  }, 60_000);
  it('the app default is used only for a project with no account of its own, and only when set', async () => {
    expect(await checkDefaultOnlyWhenSet()).toEqual([]);
    // Mutant default-always-applies: the default wins over a project's own account.
    claudeDefaultRules.pick = (project, fallback) =>
      fallback !== null
        ? { row: fallback, source: 'default' }
        : project === null
          ? null
          : { row: project, source: 'project' };
    try {
      expect((await checkDefaultOnlyWhenSet()).length).toBeGreaterThan(0);
    } finally {
      resetClaudeDefaultRules();
    }
    // Mutant fallback: with no default set, an unassigned project still gets the person's first account.
    expect((await checkDefaultOnlyWhenSet(fallback)).length).toBeGreaterThan(0);
  }, 180_000);

  it('an API-key Claude account’s key reaches only its own run’s environment', async () => {
    const secret = shapelessKey();
    const created = await w.http<AiAccount>(w.alice, 'POST', '/v1/ai-accounts', {
      label: 'acct-KK',
      vendor: 'anthropic',
      scope: 'person',
      secret,
    });
    expect(created.status, created.raw).toBe(200);
    const key = created.json;
    forgetIds.push(key.id);
    expect(await checkKeyOnlyInChild(key, secret)).toEqual([]);
    // Mutant key-everywhere: every Claude Code run, whatever its account, is given this key.
    const keyEverywhere: Seams = {
      signIns: (base: EngineSignInPort): EngineSignInPort => ({
        async signIn(accountId, engine) {
          const own = await base.signIn(accountId, engine);
          if (own.kind !== 'claude-config' || engine !== 'claude-code') return own;
          const keyed = await base.signIn(key.id, engine);
          return keyed.kind === 'api-key'
            ? { ...keyed, accountId, claudeFolders: { config: own.configDir, home: own.homeDir } }
            : own;
        },
      }),
    };
    expect((await checkKeyOnlyInChild(key, secret, keyEverywhere)).length).toBeGreaterThan(0);
    // Mutant key-in-log: the sign-in writes the key it opened into the server's log (as a careless debug line would).
    const keyInLog: Seams = {
      signIns: (base: EngineSignInPort): EngineSignInPort => ({
        async signIn(accountId, engine) {
          const signIn = await base.signIn(accountId, engine);
          if (signIn.kind === 'api-key')
            w.t.built.app.log.info(`opened ${signIn.vendor} sign-in ${signIn.secret.reveal()}`);
          return signIn;
        },
      }),
    };
    expect((await checkKeyOnlyInChild(key, secret, keyInLog)).length).toBeGreaterThan(0);
  }, 180_000);

  it('subscription rollover answers "not available"', async () => {
    expect(await checkRollover(NO_ROLLOVER)).toEqual([]);
    expect((await checkRollover(movingRollover)).length).toBeGreaterThan(0);
  });
}
