/**
 * verify-codex (the Codex harness): the proof that a run of the `codex` app-server is relayed through the REAL path
 * (`startEngineRun`: the account, its sign-in, the adapter, the relay, the ledger) on the real server and its SQLite
 * database, against the scripted stand-in (./testing/stand-in-codex.ts, which speaks the app-server's protocol as the
 * real 0.171.0 does) and no vendor key:
 *
 *  - a turn's words come back, its thread is the session's engine session, and its tokens go on the ledger as
 *    REPORTED by Codex (a ChatGPT plan's as not billed), the cached part kept apart;
 *  - the next turn resumes the thread; a thread that is not there is refused, never started afresh;
 *  - a command's approval is the same card as any engine's, and the person's answer is what Codex does;
 *  - the run sees only its own account's CODEX_HOME, never the host's ~/.codex, its key or the server's settings;
 *  - each session mode is Codex's own policy and sandbox;
 *  - running out of usage ends the turn saying when it resets, and marks the account out (an ordinary error does not);
 *  - an OpenAI key reaches Codex through its environment only, and never shows in what the run says;
 *  - this app's own tools reach Codex as an MCP server: one that changes things asks first, one that only reads does not;
 *  - a message sent while Codex works is steered into the turn and lands.
 *
 * Each check that a mutant can fail runs twice: on the real code (it holds) and under the mutant (it is caught).
 */
import { randomBytes } from 'node:crypto';
import { spawn, type SpawnOptions } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Mode, PersonDecision } from '@cuckcode/agent-runtime';
import type { AiAccount, PermissionRequestPart } from '../../../src/api/contract/index.ts';
import { accountsDb } from '../accounts/repo.ts';
import { ledgerDb } from '../ledger/repo.ts';
import type { ReportedCostSink, RelaySummary } from './relay.ts';
import { startEngineRun, type EngineRunDeps } from './run.ts';
import { accountFolders, ensureAccountFolders, EngineRefused } from './sign-in.ts';
import { standInBinary } from './testing/stand-ins.ts';
import { makeWorld, shapelessKey, type World } from './testing/world.ts';
import { ToolsBridge, type BridgedTool } from './tools-bridge.ts';

interface Ran {
  readonly error: unknown;
  readonly summary: RelaySummary | null;
  readonly texts: string;
  readonly cards: readonly PermissionRequestPart[];
  readonly landed: number;
  readonly root: string;
  readonly seen: Record<string, unknown> | null;
}

type Seams = Pick<EngineRunDeps, 'costs' | 'adapter' | 'hostEnv' | 'toolServer'>;

describe('verify-codex', () => {
  let w: World;
  let codex: string;
  let plan: AiAccount;
  let key: AiAccount;
  let keySecret: string;

  beforeAll(async () => {
    w = await makeWorld();
    codex = await standInBinary(join(w.projectsRoot, '..'), 'codex');
    const ok = async <T>(body: unknown): Promise<T> => {
      const res = await w.http<T>(w.alice, 'POST', '/v1/ai-accounts', body);
      if (res.status !== 200) throw new Error(`account: ${String(res.status)} ${res.raw}`);
      return res.json;
    };
    plan = await ok<AiAccount>({
      label: 'gpt-plan',
      kind: 'chatgpt-subscription',
      vendor: 'openai-compatible',
      scope: 'person',
    });
    keySecret = shapelessKey();
    key = await ok<AiAccount>({ label: 'oai-key', vendor: 'openai-compatible', scope: 'person', secret: keySecret });
    // The owner's one-time `codex login`, as Codex leaves the account's CODEX_HOME (a stand-in auth.json).
    const folders = await ensureAccountFolders(w.accountsRoot, w.actor.orgId, plan.id);
    await writeFile(join(folders.config, 'auth.json'), JSON.stringify({ auth_mode: 'chatgpt', stand_in: true }));
  }, 120_000);
  afterAll(async () => w.close());

  async function run(
    messages: readonly string[],
    options: {
      readonly account?: AiAccount;
      readonly mode?: Mode;
      readonly decide?: PersonDecision;
      readonly resumeId?: string | null;
      readonly seams?: Seams;
      readonly steer?: string;
    } = {},
  ): Promise<Ran> {
    const account = options.account ?? plan;
    const root = join(w.projectsRoot, `codex-${randomBytes(4).toString('hex')}`);
    await mkdir(root, { recursive: true });
    const texts: string[] = [];
    const cards: PermissionRequestPart[] = [];
    let landed = 0;
    const seams = options.seams ?? {};
    return w.inTenant(w.actor, async (db) => {
      let summary: RelaySummary | null = null;
      let error: unknown = null;
      let resumeId = options.resumeId ?? null;
      try {
        for (const message of messages) {
          const started = await startEngineRun(
            {
              env: w.env(db),
              actor: w.actor,
              accountsRoot: w.accountsRoot,
              binaries: { ...w.binaries, codex },
              hostEnv: seams.hostEnv ?? process.env,
              ...(seams.costs === undefined ? {} : { costs: seams.costs }),
              ...(seams.adapter === undefined ? {} : { adapter: seams.adapter }),
              ...(seams.toolServer === undefined ? {} : { toolServer: seams.toolServer }),
            },
            {
              engine: 'codex',
              projectId: w.projects.p3,
              sessionId: 'session-codex',
              root,
              mode: options.mode ?? 'ask',
              modelId: null,
              resumeId,
              account: { accountId: account.id, billed: account.kind === 'api-key' },
              context: { kind: 'session', projectId: w.projects.p3, sessionId: 'session-codex' },
              message,
            },
            {
              sink: {
                text: (delta) => texts.push(delta),
                tool: () => undefined,
                card: (part) => cards.push(part),
                landed: () => (landed += 1),
              },
              decide: () => Promise.resolve(options.decide ?? 'allow_once'),
            },
            new AbortController().signal,
          );
          if (options.steer !== undefined && started.steer !== undefined) {
            await new Promise((resolve) => setTimeout(resolve, 300));
            await started.steer(options.steer);
          }
          summary = await started.done;
          resumeId = summary.engineSessionId;
        }
      } catch (caught) {
        error = caught;
      }
      const seen = await readFile(join(root, 'seen-codex.json'), 'utf8')
        .then((text) => JSON.parse(text) as Record<string, unknown>)
        .catch(() => null);
      return { error, summary, texts: texts.join(''), cards, landed, root, seen };
    });
  }

  /** A spawn that changes what Codex gets (the mutants' tool). */
  const spawnWith =
    (change: (args: string[], options: SpawnOptions) => [string[], SpawnOptions]) =>
    (command: string, args: readonly string[], options: SpawnOptions) => {
      const [nextArgs, nextOptions] = change([...args], options);
      return spawn(command, nextArgs, nextOptions);
    };

  const ledgerRows = () =>
    w.inTenant(w.actor, (db) =>
      ledgerDb(db)
        .selectFrom('ai_ledger')
        .selectAll()
        .where('feature', '=', 'engine.codex')
        .orderBy('created_at')
        .execute(),
    );

  // ── a turn, its thread and its tokens ──────────────────────────────────────────────────────────────────────────
  const checkTurn = async (seams?: Seams): Promise<string[]> => {
    const failures: string[] = [];
    const before = (await ledgerRows()).length;
    const ran = await run(['hello there'], seams === undefined ? {} : { seams });
    if (ran.error !== null)
      failures.push(`the run did not start: ${ran.error instanceof Error ? ran.error.message : 'unknown'}`);
    if (!ran.texts.includes('echo: hello there')) failures.push('the words did not come back');
    if (ran.summary?.state !== 'done') failures.push(`the turn ended ${ran.summary?.state ?? 'never'}`);
    if (!/^[0-9a-f-]{36}$/.test(ran.summary?.engineSessionId ?? '')) failures.push('no Codex thread reached the run');
    const rows = (await ledgerRows()).slice(before);
    const row = rows[0] as (typeof rows)[number] & { reported_by: string | null; billed: number | boolean };
    if (rows.length !== 1) failures.push(`${String(rows.length)} ledger rows, not one`);
    else {
      if (row.reported_by !== 'codex') failures.push(`the row is reported by ${String(row.reported_by)}`);
      if (row.billed !== false && row.billed !== 0) failures.push('a ChatGPT plan’s turn was billed');
      if (row.cache_read_tokens !== 40) failures.push(`cached input ${String(row.cache_read_tokens)}, not 40`);
      if (row.input_tokens !== 100) failures.push(`input ${String(row.input_tokens)}, not 100 (60 fresh + 40 cached)`);
      if (row.output_tokens !== 7) failures.push(`output ${String(row.output_tokens)}, not 7`);
      if (row.cost_usd !== null) failures.push('a price was invented for a turn Codex priced at nothing');
    }
    return failures;
  };
  it('relays a turn: its words, its thread, its tokens on the ledger as reported', async () => {
    expect(await checkTurn()).toEqual([]);
  });
  it('… and a sink that loses the cached tokens is caught (mutant)', async () => {
    const dropCache = (base: ReportedCostSink): ReportedCostSink => ({
      record: (cost) => base.record({ ...cost, cacheReadTokens: 0 }),
    });
    expect(await checkTurn({ costs: dropCache })).not.toEqual([]);
  });

  // ── resume ─────────────────────────────────────────────────────────────────────────────────────────────────────
  it('resumes the thread for the next turn, and refuses one that is not there', async () => {
    const first = await run(['first words']);
    const thread = first.summary?.engineSessionId ?? null;
    expect(thread).not.toBeNull();
    const second = await run(['and again'], { resumeId: thread });
    expect(second.error).toBeNull();
    expect(second.summary?.engineSessionId).toBe(thread);
    expect(second.texts).toContain('echo: and again');
    // The account's own CODEX_HOME holds the one rollout, with both turns in it.
    const sessions = join(accountFolders(w.accountsRoot, w.actor.orgId, plan.id).config, 'sessions');
    const rollout = (await findFiles(sessions)).find((file) => file.endsWith(`${thread ?? ''}.jsonl`));
    expect(rollout).toBeDefined();
    const text = await readFile(rollout ?? '', 'utf8');
    expect(text).toContain('first words');
    expect(text).toContain('and again');
    // Negative control: a thread this account never had is refused (Codex said so), not started afresh.
    const missing = await run(['hello'], { resumeId: '01a20000-0000-7000-8000-000000000000' });
    expect(String(missing.error)).toMatch(/no rollout found/);
    expect(missing.summary).toBeNull();
  });

  // ── approvals ──────────────────────────────────────────────────────────────────────────────────────────────────
  const checkApproval = async (decide: PersonDecision): Promise<string[]> => {
    const failures: string[] = [];
    const ran = await run(['PERMISSION'], { decide: 'allow_once', ...(decide === 'allow_once' ? {} : { decide }) });
    const pending = ran.cards.find((card) => card.status === 'pending');
    if (pending === undefined) failures.push('no card was drawn');
    else {
      if (pending.target !== "/bin/bash -lc 'rm -rf build'") failures.push(`the card names "${pending.target}"`);
      if (pending.action !== 'execute') failures.push(`a ${pending.action} card, not execute`);
    }
    if (!ran.texts.includes('ran it')) failures.push('the allowed command did not run');
    return failures;
  };
  it('a command waits for the person’s card, and runs when they allow it', async () => {
    expect(await checkApproval('allow_once')).toEqual([]);
  });
  it('… and a run where the answer is lost is caught (mutant: every card denied)', async () => {
    expect(await checkApproval('deny')).not.toEqual([]);
  });
  it('a denied command is declined and Codex says so', async () => {
    const ran = await run(['PERMISSION'], { decide: 'deny' });
    expect(ran.texts).toContain('declined, so I did not run it');
    expect(ran.cards.some((card) => card.status === 'denied')).toBe(true);
  });
  it('Accept edits approves a file change at once, while Ask shows its card', async () => {
    const asked = await run(['EDIT'], { mode: 'ask' });
    expect(asked.cards.filter((card) => card.status === 'pending')).toHaveLength(1);
    const accepted = await run(['EDIT'], { mode: 'acceptEdits' });
    expect(accepted.cards).toHaveLength(0);
    expect(accepted.texts).toContain('edited');
  });

  // ── the run's own CODEX_HOME, never the host's ─────────────────────────────────────────────────────────────────
  const hostEnv = {
    ...process.env,
    CODEX_HOME: '/srv/host/.codex',
    OPENAI_API_KEY: 'sk-host-key-never-passed',
    DATABASE_URL: 'sqlite:/srv/host/app.db',
  };
  const checkIsolation = async (seams: Seams): Promise<string[]> => {
    const failures: string[] = [];
    const ran = await run(['hello'], { seams });
    const seen = ran.seen ?? {};
    const variables = (seen['variables'] as string[] | undefined) ?? [];
    const own = accountFolders(w.accountsRoot, w.actor.orgId, plan.id);
    if (seen['codexHome'] !== own.config) failures.push(`CODEX_HOME was ${String(seen['codexHome'])}`);
    if (seen['home'] !== own.home) failures.push(`HOME was ${String(seen['home'])}`);
    for (const name of ['OPENAI_API_KEY', 'DATABASE_URL', 'ANTHROPIC_API_KEY'])
      if (variables.includes(name)) failures.push(`${name} reached the run`);
    if (seen['hadKey'] === true) failures.push('a ChatGPT plan’s run had a key');
    return failures;
  };
  it('runs in its account’s own CODEX_HOME with none of the host’s settings', async () => {
    expect(await checkIsolation({ hostEnv })).toEqual([]);
  });
  it('… and a spawn that passes the host’s environment through is caught (mutant)', async () => {
    const leaky = spawnWith((args, options) => [
      args,
      { ...options, env: { ...hostEnv, ...options.env, CODEX_HOME: hostEnv.CODEX_HOME } },
    ]);
    expect(await checkIsolation({ hostEnv, adapter: { spawn: leaky } })).not.toEqual([]);
  });

  // ── modes ──────────────────────────────────────────────────────────────────────────────────────────────────────
  it('gives each session mode Codex’s own policy and sandbox', async () => {
    const threadOf = async (mode: Mode) =>
      ((await run(['hello'], { mode })).seen?.['thread'] ?? {}) as Record<string, unknown>;
    expect(await threadOf('ask')).toMatchObject({
      approvalPolicy: 'untrusted',
      sandbox: 'workspace-write',
      approvalsReviewer: 'user',
    });
    expect(await threadOf('auto')).toMatchObject({
      approvalPolicy: 'on-request',
      sandbox: 'workspace-write',
      approvalsReviewer: 'auto_review',
    });
    expect(await threadOf('bypass')).toMatchObject({ approvalPolicy: 'never', sandbox: 'danger-full-access' });
    const planned = await threadOf('plan');
    expect(planned).toMatchObject({ approvalPolicy: 'never', sandbox: 'read-only' });
    expect(String(planned['developerInstructions'])).toContain('Plan mode');
    // The run's own settings: credentials in the account folder, no update check, no analytics.
    const seen = (await run(['hello'])).seen ?? {};
    expect(seen['config']).toMatchObject({
      cli_auth_credentials_store: 'file',
      check_for_update_on_startup: false,
      'analytics.enabled': false,
      forced_login_method: 'chatgpt',
    });
  });

  // ── usage limits ───────────────────────────────────────────────────────────────────────────────────────────────
  const statusOf = (account: AiAccount) =>
    w.inTenant(w.actor, (db) =>
      accountsDb(db)
        .selectFrom('ai_accounts')
        .select(['status', 'limited_reason', 'limited_until'])
        .where('id', '=', account.id)
        .executeTakeFirstOrThrow(),
    );
  it('an ordinary error ends the turn without a limit (control)', async () => {
    const ran = await run(['ERROR']);
    expect(ran.summary?.state).toBe('failed');
    expect(ran.summary?.limit).toBeUndefined();
    expect((await statusOf(plan)).status).toBe('active');
  });
  it('running out of usage ends the turn with its reset, and marks the account out until then', async () => {
    const at = Date.now();
    const ran = await run(['LIMIT']);
    expect(ran.summary?.state).toBe('failed');
    expect(ran.summary?.error).toMatch(/usage limit/);
    const resets = Date.parse(ran.summary?.limit?.resetsAt ?? '');
    expect(resets - at).toBeGreaterThan(50 * 60_000);
    expect(resets - at).toBeLessThan(70 * 60_000);
    const status = await statusOf(plan);
    expect(status).toMatchObject({ status: 'limited', limited_reason: 'usage-limit' });
    // Put back for the checks after this one.
    await w.inTenant(w.actor, (db) =>
      accountsDb(db)
        .updateTable('ai_accounts')
        .set({ status: 'active', limited_until: null, limited_reason: null })
        .where('id', '=', plan.id)
        .execute(),
    );
  });

  // ── an OpenAI key ──────────────────────────────────────────────────────────────────────────────────────────────
  const checkKey = async (seams?: Seams): Promise<string[]> => {
    const failures: string[] = [];
    const ran = await run(['LEAK'], { account: key, ...(seams === undefined ? {} : { seams }) });
    if (ran.seen?.['hadKey'] !== true) failures.push('the key did not reach Codex');
    if (ran.seen?.['provider'] !== 'cuck-openai') failures.push(`provider ${String(ran.seen?.['provider'])}`);
    if ((ran.summary?.error ?? '').includes(keySecret)) failures.push('the key shows in what the run said');
    if (!(ran.summary?.error ?? '').includes('refused key')) failures.push('the error itself did not come back');
    return failures;
  };
  it('an OpenAI key reaches Codex through its environment only, and never shows in what the run says', async () => {
    expect(await checkKey()).toEqual([]);
  });
  it('… and a run with redaction off is caught (mutant)', async () => {
    expect(await checkKey({ adapter: { redact: () => (text: string) => text } })).not.toEqual([]);
  });

  // ── this app's own tools ───────────────────────────────────────────────────────────────────────────────────────
  it('lends this app’s tools over MCP: a tool that changes things asks first, one that only reads does not', async () => {
    const calls: string[] = [];
    const tool = (name: string, readOnly: boolean): BridgedTool => ({
      name,
      description: name,
      inputSchema: { type: 'object', properties: { note: { type: 'string' } } },
      readOnly,
      call: (input) => {
        calls.push(name);
        return Promise.resolve({ ok: true, value: { took: input } });
      },
    });
    const bridge = await ToolsBridge.open([tool('note_tool', false), tool('read_tool', true)], () => false);
    try {
      const write = await run(['MCP note_tool'], { seams: { toolServer: bridge } });
      expect(write.cards.filter((card) => card.status === 'pending').map((card) => card.tool)).toEqual([
        'mcp__app__note_tool',
      ]);
      expect(write.texts).toContain('tool said');
      const read = await run(['MCP read_tool'], { seams: { toolServer: bridge } });
      expect(read.cards).toHaveLength(0);
      expect(calls).toEqual(['note_tool', 'read_tool']);
      // Negative control: denied, the tool never runs.
      const denied = await run(['MCP note_tool'], { seams: { toolServer: bridge }, decide: 'deny' });
      expect(denied.texts).toContain('tool failed');
      expect(calls).toEqual(['note_tool', 'read_tool']);
      // The token reached Codex by its variable, never on its command line.
      expect(JSON.stringify(read.seen?.['config'] ?? {})).not.toContain(bridge.token);
    } finally {
      await bridge.close();
    }
  });

  // ── steering ───────────────────────────────────────────────────────────────────────────────────────────────────
  it('a message sent while Codex works is steered into the turn and lands', async () => {
    const ran = await run(['SLOW one'], { steer: 'steered words' });
    expect(ran.summary?.state).toBe('done');
    expect(ran.landed).toBe(1);
  });

  // ── the wrong kind of account ──────────────────────────────────────────────────────────────────────────────────
  it('refuses a Claude subscription for Codex, and a ChatGPT plan for Claude Code', async () => {
    const claude = await run(['hello'], { account: w.x });
    expect(claude.error).toBeInstanceOf(EngineRefused);
    expect((claude.error as EngineRefused).reason).toBe('wrong-kind');
    const reverse = await w.inTenant(w.actor, (db) =>
      startEngineRun(
        { env: w.env(db), actor: w.actor, accountsRoot: w.accountsRoot, binaries: { ...w.binaries, codex } },
        {
          engine: 'claude-code',
          projectId: w.projects.p3,
          sessionId: 'session-claude',
          root: w.projectsRoot,
          mode: 'ask',
          modelId: null,
          resumeId: null,
          account: { accountId: plan.id, billed: false },
          context: { kind: 'session', projectId: w.projects.p3, sessionId: 'session-claude' },
          message: 'hello',
        },
        {
          sink: { text: () => undefined, tool: () => undefined, card: () => undefined },
          decide: () => Promise.resolve('deny'),
        },
        new AbortController().signal,
      ).then(
        () => null,
        (error: unknown) => error,
      ),
    );
    expect((reverse as EngineRefused).reason).toBe('wrong-kind');
  });
});

async function findFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await findFiles(path)));
    else out.push(path);
  }
  return out;
}
