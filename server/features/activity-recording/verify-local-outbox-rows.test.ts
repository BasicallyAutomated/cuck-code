/**
 * verify-local-outbox-rows (P.8 and P.15, the app halves; L.21): what a LINKED local app keeps for its hub, and what
 * it shows on the desktop.
 *
 * Part 1, the REAL engine (server/main.ts, a fresh SQLite app folder, the environment the desktop app
 * gives it, ENGINE_PARENT_PIPE=1 as engine.rs sets it), a stand-in hub speaking hub API 2.0 with the SDK's own rules
 * (../app-link/testing/stand-in-hub.ts) and a stand-in vendor behind a priced model:
 *
 *   U  unlinked (negative control): a priced turn whose command waits on an approval keeps NO link row at all, and
 *      still shows its desktop note (the desktop does not need the link)
 *   A  linked: a priced turn runs a test command through an approval. The hub gets exactly one `spend` row per priced
 *      ledger row (dedupe `ledger:<id>`, the person's own ledger: `hubBusinessId` null), `insight` rows for the tool
 *      call, the test run and the review wait, and `attention` rows for the approval (in the notification's own
 *      transaction) and the finished turn; the approval's desktop note is a `desktop-notify` line on stdout
 *   R  relaunch: a priced ledger row planted while the app was stopped (a moment the producer missed) is kept by the
 *      launch sweep, once; everything else is still exactly once at the hub (the sweep re-keeps it all as no-ops)
 *
 * Part 2, mutants, on the same local engine in-process (LOCAL_MODULES on SQLite, linked to a stand-in hub). Each
 * check passes on the real rules and fails under its mutant:
 *   - the spend row written outside the ledger write's transaction (a rolled-back write leaves a spend row)
 *   - a dedupe key per attempt instead of per event (one ledger row enqueued twice keeps two)
 *   - attention not forwarded (an approval's notification keeps no attention row)
 *   - rows of a project linked to a hub job land `unlinked` (P.15/P.5: every insight row, and the spend row, of a
 *     linked project names the job and its business; a deploy row carries the change times of what it shipped,
 *     C4d.2: the first and last commit since the previous deploy, the last lane merge, the count and the deploy's end;
 *     a second deploy with nothing new says `commits: 0` and null times, never a guessed instant)
 *   - a test run under an unknown runner name is recognised from its structured result (P.15: a TAP report in the
 *     command's output gives the counts), a prose line starting "ok" is not one, and the runner-name list still counts
 *     a runner that prints no report; the mutant ignores the structured result
 *   - a deploy's `mergedAt` outlives a relaunch (C4d.2: a lane merge is kept as a change mark when it happens; the
 *     app is built again on the same folder, its lane records gone, and the deploy still names the merge). Negative
 *     control: a lane closed (abandoned) before the restart leaves no merge; the mutant keeps the merge only at the
 *     turn end, which a relaunch between the merge and the deploy loses
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Step, Turn } from '@cuckcode/agent-runtime';
import type { AppLinkRow } from '../../../packages/sdk/src/hub/app-link/index.ts';
import { parseHubInsightPayload, parseHubSpendPayload } from '../../../packages/sdk/src/hub/index.ts';
import type {
  AppLinkStatus,
  ApprovalRequest,
  CodeSession,
  CursorPage,
  LedgerPage,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { startStandInVendor, type StandInVendor, type VendorTurn } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { buildApp, migrationSources, type BuiltApp } from '../../core/app.ts';
import { loadConfig } from '../../core/config.ts';
import { createDb, type DbHandle } from '../../core/db/port.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { linkJob } from '../app-link/ops/store.ts';
import { StandInHub } from '../app-link/testing/stand-in-hub.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { enqueueLocalSpend, vendorOf } from '../ledger/hub-spend.ts';
import { HUB_SPEND_SCHEMA } from '../../../packages/sdk/src/hub/spend.ts';
import { insertLedgerRow, type LedgerInsert } from '../ledger/repo.ts';
import { desktopSeams, resetDesktopSeams, type DesktopNote } from '../notifications/desktop.ts';
import { activitySeams, resetActivitySeams, type ActivitySeams } from './outbox.ts';
import { deployChanges } from './changes.ts';
import { recordTurnInsights } from './turn.ts';
import { laneWorkspacesOf } from '../lanes/workspace.ts';
import { openForCode } from '../code/workspace.ts';
import { localPrincipal } from '../auth/local.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const BOOT_MS = 60_000;
const WAIT_MS = 45_000;
const MODEL = 'openai/gpt-5-mini';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, probe: () => Promise<T | null> | T | null, ms = WAIT_MS): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

// ── part 1: the real engine ──────────────────────────────────────────────────────────────────────────────────────

interface Engine {
  readonly port: number;
  readonly token: string;
  readonly child: ChildProcess;
  readonly exited: Promise<number | string | null>;
  /** Every stdout line (the desktop notes among the logs). */
  readonly lines: string[];
}

const running = new Set<ChildProcess>();

function launcherEnv(dir: string, token: string, vendor: StandInVendor): NodeJS.ProcessEnv {
  return {
    PATH: process.env['PATH'],
    HOME: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    LOCAL_TOKEN: token,
    // Its stand-in vendor answers turns, not a reviewer, a critic or a plan gate: the old defaults (`tierA`); every
    // switch on is proven by the benchmark's real runs.
    CUCK_QUALITY_ARM: 'tierA',
    DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
    PROJECTS_ROOT: join(dir, 'projects'),
    NODE_ENV: 'production',
    MIGRATE_ON_START: 'true',
    LOG_LEVEL: 'warn',
    LAN_PORT: '0',
    LOCAL_VAULT_STORE: 'file',
    // The command runs on this machine: the sandbox is not what this proof is about.
    LOCAL_SANDBOX: 'off',
    // As src-tauri/src/engine.rs launches it: the desktop app holds the pipe and reads the notes.
    ENGINE_PARENT_PIPE: '1',
    OPENAI_API_KEY: `sk-test-${randomBytes(12).toString('hex')}`,
    OPENAI_BASE_URL: vendor.baseUrl,
  };
}

function launch(dir: string, vendor: StandInVendor): Promise<Engine> {
  const token = randomBytes(32).toString('hex');
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [MAIN], {
      env: launcherEnv(dir, token, vendor),
      cwd: SERVER_ROOT,
      // stdin a pipe the test holds, as the app does (main.ts reads none; packaging/engine/boot.ts would).
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    running.add(child);
    const exited = new Promise<number | string | null>((resolve) =>
      child.once('exit', (code, signal) => {
        running.delete(child);
        resolve(code ?? signal);
      }),
    );
    let err = '';
    const lines: string[] = [];
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`no engine-ready line within ${String(BOOT_MS)} ms: ${err.slice(-2000)}`));
    }, BOOT_MS);
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString('utf8')));
    void exited.then(() => {
      clearTimeout(timer);
      fail(new Error(`the engine exited before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      lines.push(line);
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      done({ port: Number(match[1]), token, child, exited, lines });
    });
  });
}

async function stop(engine: Engine): Promise<void> {
  if (engine.child.exitCode === null && engine.child.signalCode === null) engine.child.kill('SIGTERM');
  await engine.exited;
}

async function call<T>(engine: Engine, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${engine.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (response.status !== 200) throw new Error(`${method} ${path}: ${String(response.status)} ${text.slice(0, 400)}`);
  return (text === '' ? null : JSON.parse(text)) as T;
}

/** One reply, its prompt answered through the approval (the person at the approvals center); its approval ids. */
async function turn(engine: Engine, sessionId: string, runKey: string, content: string): Promise<string[]> {
  const approvals: string[] = [];
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}/v1/code/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ clientMessageId: `${runKey}-q`, assistantClientMessageId: runKey, content }),
    signal: AbortSignal.timeout(WAIT_MS),
  });
  if (response.status !== 200 || response.body === null) throw new Error(`send: ${String(response.status)}`);
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (!line.startsWith('data: ')) continue;
      const event = JSON.parse(line.slice(6)) as StreamEvent;
      if (event.type === 'message.completed') completed = true;
      if (event.type !== 'message.part' || event.part.type !== 'permission_request') continue;
      if (event.part.status !== 'pending') continue;
      const cardId = event.part.id;
      const approval = await until('the prompt filed as an approval', async () => {
        const page = await call<CursorPage<ApprovalRequest>>(
          engine,
          'GET',
          '/v1/approvals?state=pending&source=agent&limit=50',
        );
        return (
          page.data.find(
            (candidate) => (candidate.meta as { permissionRequestId?: string }).permissionRequestId === cardId,
          ) ?? null
        );
      });
      approvals.push(approval.id);
      await sleep(150); // a review wait the person took
      await call(engine, 'POST', `/v1/approvals/${approval.id}/decision`, {
        actionId: 'allow_once',
        argsHash: approval.argsHash,
      });
    }
  }
  if (!completed) throw new Error(`the reply ${runKey} did not complete`);
  return approvals;
}

/** The desktop notes the engine printed (as engine.rs reads them). */
const notesOf = (engine: Engine): DesktopNote[] =>
  engine.lines.flatMap((line) =>
    line.startsWith('desktop-notify ') ? [JSON.parse(line.slice('desktop-notify '.length)) as DesktopNote] : [],
  );

const payload = (row: AppLinkRow): Readonly<Record<string, unknown>> => row.payload;

describe('verify-local-outbox-rows: the real engine (main.ts, MODE=local)', () => {
  let dir: string;
  let hub: StandInHub;
  let vendor: StandInVendor;
  const engines: Engine[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-local-outbox-'));
    hub = new StandInHub({ heartbeatMs: 250 });
    await hub.start();
    vendor = await startStandInVendor((request: VendorTurn) => {
      // [U] and [A]: one command (a test run), then the answer.
      return request.results === 0
        ? { calls: [{ name: 'run_command', args: { command: 'npm test' } }] }
        : { text: `done ${/\[([A-Z])\]/.exec(request.prompt)?.[1] ?? ''}` };
    });
  }, 30_000);

  afterAll(async () => {
    for (const engine of engines) await stop(engine).catch(() => undefined);
    for (const child of running) child.kill('SIGKILL');
    await vendor.close();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('U unlinked keeps nothing; A linked keeps spend, insight and attention once; R a relaunch keeps each once', async () => {
    let engine = await launch(dir, vendor);
    engines.push(engine);
    await call(engine, 'PUT', '/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [ENV_ACCOUNT_IDS['openai-compatible']],
      borrowFrom: null,
    });
    await call(engine, 'PUT', '/v1/models/chains', {
      role: 'coder',
      featureKey: null,
      entries: [{ modelId: MODEL, requires: ['tools'] }],
    });
    const project = await call<{ id: string }>(engine, 'POST', '/v1/code/projects', {
      name: 'Outbox',
      source: { kind: 'empty' },
    });
    // Named up front: an untitled session takes its first message's line as its title (87bad327), and a title is
    // what the attention rows name; the prompts below must not reach the hub any other way.
    const session = await call<CodeSession>(engine, 'POST', `/v1/code/projects/${project.id}/sessions`, {
      title: 'Outbox session',
      toolHost: 'server',
      permissionMode: 'ask',
    });
    const db = () => new DatabaseSync(join(dir, 'cuck.db'), { readOnly: true });
    const outboxRows = (): number => {
      const handle = db();
      try {
        return (handle.prepare('select count(*) as n from link_outbox').get() as { n: number }).n;
      } finally {
        handle.close();
      }
    };
    const pricedLedgerIds = async (): Promise<string[]> =>
      (await call<LedgerPage>(engine, 'GET', `/v1/ai-ledger?limit=100&projectId=${project.id}`)).rows
        .filter((row) => row.outcome === 'ok' && row.costUsd !== null)
        .map((row) => row.id);

    // ── U: unlinked (negative control) ──
    const [unlinkedApproval] = await turn(engine, session.id, 'reply-u', '[U] run the tests');
    const unlinkedLedger = await pricedLedgerIds();
    expect(unlinkedLedger.length, 'the unlinked turn was priced').toBeGreaterThanOrEqual(2);
    await sleep(1_500); // the turn-end edge and the notification job
    expect(outboxRows(), 'an unlinked app keeps no link row').toBe(0);
    const unlinkedNote = await until('the unlinked approval’s desktop note', () => {
      const notes = notesOf(engine).filter((note) => note.category === 'approval');
      return notes.length > 0 ? notes : null;
    });
    expect(unlinkedNote[0]?.id).toMatch(/^notification:/);
    expect(unlinkedApproval).toBeDefined();

    // ── pair ──
    const paired = await call<AppLinkStatus>(engine, 'POST', '/v1/app-link/pair', {
      hubUrl: hub.url,
      code: hub.issueCode(),
      name: 'outbox test',
    });
    expect(paired.state).not.toBe('unlinked');

    // ── A: linked ──
    const notesBefore = notesOf(engine).length;
    const [approvalId] = await turn(engine, session.id, 'reply-a', '[A] run the tests');
    expect(approvalId).toBeDefined();
    const linkedLedger = (await pricedLedgerIds()).filter((id) => !unlinkedLedger.includes(id));
    expect(linkedLedger.length, 'the linked turn was priced').toBeGreaterThanOrEqual(2);
    const kept = (kind: string) => hub.ledger.rows.filter((row) => row.kind === kind);
    const spendFor = (ids: readonly string[]) =>
      kept('spend').filter((row) => ids.includes(String(payload(row)['ledgerRowId'])));
    await until('the spend, insight and attention rows at the hub', () => {
      const insights = kept('insight').map((row) => payload(row)['measure']);
      const attention = kept('attention').map((row) => payload(row)['category']);
      return spendFor(linkedLedger).length >= linkedLedger.length &&
        insights.includes('tool-call') &&
        insights.includes('test-run') &&
        insights.includes('review-wait') &&
        attention.includes('approval') &&
        attention.includes('finished')
        ? true
        : null;
    });
    // Exactly one spend row per priced ledger row, the person's own ledger; none for the unlinked turn's.
    expect(spendFor(linkedLedger).map((row) => payload(row)['ledgerRowId'])).toEqual(
      expect.arrayContaining(linkedLedger),
    );
    expect(spendFor(linkedLedger)).toHaveLength(linkedLedger.length);
    expect(spendFor(unlinkedLedger), 'nothing from before the link').toEqual([]);
    for (const row of kept('spend')) {
      expect(payload(row)).toMatchObject({
        schema: HUB_SPEND_SCHEMA,
        attribution: 'unattributed',
        subject: null,
        hubBusinessId: null,
        vendor: vendorOf(MODEL),
        projectId: project.id,
      });
      expect(payload(row)['launchSiteJobId']).toBeUndefined();
    }
    const insight = (measure: string) => kept('insight').filter((row) => payload(row)['measure'] === measure);
    expect(insight('tool-call').map((row) => payload(row)['tool'])).toContain('run_command');
    expect(insight('test-run')[0]?.payload).toMatchObject({ via: 'command', sessionId: session.id });
    expect(typeof insight('test-run')[0]?.payload['exitCode']).toBe('number');
    expect(insight('review-wait').find((row) => payload(row)['approvalId'] === approvalId)?.payload).toMatchObject({
      outcome: 'approved',
    });
    const approvalAttention = kept('attention').filter((row) => payload(row)['category'] === 'approval');
    expect(approvalAttention.map((row) => (payload(row)['ref'] as { id: string }).id)).toContain(approvalId);
    // The desktop: the approval's note and the finished turn's, through the engine's pipe.
    const linkedNotes = notesOf(engine).slice(notesBefore);
    expect(linkedNotes.map((note) => note.category)).toEqual(expect.arrayContaining(['approval', 'finished']));
    // Nothing in any row is a command's output or a prompt.
    expect(JSON.stringify(hub.ledger.rows)).not.toContain('run the tests');

    // ── R: relaunch, with a priced ledger row the producer missed ──
    const before = hub.ledger.rows.length;
    const counts = () => ({
      spend: kept('spend').length,
      insight: kept('insight').length,
      attention: kept('attention').length,
    });
    const keptBefore = counts();
    await stop(engine);
    const planted = randomUUID();
    const write = new DatabaseSync(join(dir, 'cuck.db'));
    write
      .prepare(
        `insert into ai_ledger (id, org_id, user_id, project_id, model_id, role, feature, outcome, input_tokens,
           output_tokens, cost_usd, created_at) values (?, ?, ?, ?, ?, 'coder', 'agent', 'ok', 10, 5, 0.0042, ?)`,
      )
      .run(planted, LOCAL_ORG_ID, LOCAL_USER_ID, project.id, MODEL, new Date().toISOString());
    write.close();
    engine = await launch(dir, vendor);
    engines.push(engine);
    await until('the planted row kept by the launch sweep', () => (spendFor([planted]).length > 0 ? true : null));
    await until('the outbox drained', async () =>
      (await call<AppLinkStatus>(engine, 'GET', '/v1/app-link')).pendingRows === 0 ? true : null,
    );
    await sleep(6_000); // one more drain tick: a duplicate would land now
    expect(spendFor([planted]), 'the missed row once').toHaveLength(1);
    expect(counts()).toEqual({ ...keptBefore, spend: keptBefore.spend + 1 });
    expect(hub.ledger.rows.length).toBe(before + 1);
    expect(spendFor(linkedLedger)).toHaveLength(linkedLedger.length);
    expect(hub.refusals.filter((refusal) => refusal.path.endsWith('/batches'))).toEqual([]);
  }, 240_000);
});

// ── part 2: mutants, the local engine in-process ─────────────────────────────────────────────────────────────────

interface InProcess {
  readonly built: BuiltApp;
  readonly handle: DbHandle;
}

describe('verify-local-outbox-rows: mutants (the local engine in-process)', () => {
  let dir: string;
  let hub: StandInHub;
  let engine: InProcess;
  const notes: DesktopNote[] = [];

  const ledgerInsert = (): LedgerInsert => ({
    id: randomUUID(),
    orgId: LOCAL_ORG_ID,
    userId: LOCAL_USER_ID,
    projectId: null,
    role: 'coder',
    feature: 'agent',
    outcome: 'ok',
    accountId: null,
    accountLabel: null,
    modelId: MODEL,
    tier: null,
    reason: null,
    hops: [],
    inputTokens: 12,
    outputTokens: 7,
    costUsd: 0.0031,
    costGap: null,
    at: new Date(),
  });
  /** Link rows matching `where` (a second, read-only connection: what is committed). */
  const outbox = (where: string, value: string): number => {
    const reader = new DatabaseSync(join(dir, 'local.db'), { readOnly: true });
    try {
      return (reader.prepare(`select count(*) as n from link_outbox where ${where}`).get(value) as { n: number }).n;
    } finally {
      reader.close();
    }
  };

  async function underMutant(patch: Partial<ActivitySeams>, check: () => Promise<void>): Promise<void> {
    Object.assign(activitySeams, patch);
    try {
      await expect(check()).rejects.toThrow();
    } finally {
      resetActivitySeams();
    }
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'verify-local-outbox-mutants-'));
    hub = new StandInHub({ heartbeatMs: 250 });
    await hub.start();
    const file = join(dir, 'local.db');
    const handle = createDb({ url: file });
    await handle.migrate(migrationSources(LOCAL_MODULES));
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_URL: `sqlite:${file}`,
      SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
      MAIL_DRIVER: 'memory',
      JOBS_ENABLED: 'false',
      RATE_LIMIT_PER_MINUTE: '0',
      RATE_LIMIT_AUTH_PER_MINUTE: '0',
      STORAGE_LOCAL_DIR: join(dir, 'storage'),
      PROJECTS_ROOT: join(dir, 'projects'),
      LLM_MODELS: 'fake/echo',
    });
    const built = buildApp({ config, database: handle, modules: LOCAL_MODULES });
    await built.app.ready();
    engine = { built, handle };
    desktopSeams.attached = () => true;
    desktopSeams.show = (note) => notes.push(note);
    const res = await built.app.inject({
      method: 'POST',
      url: '/v1/app-link/pair',
      payload: { hubUrl: hub.url, code: hub.issueCode(), name: 'mutants' },
    });
    expect(res.statusCode).toBe(200);
  }, 60_000);

  afterAll(async () => {
    resetActivitySeams();
    resetDesktopSeams();
    await engine.built.app.close();
    await engine.handle.close();
    await hub.stop();
    await rm(dir, { recursive: true, force: true });
  });

  /** A rolled-back ledger write keeps no spend row. */
  const rollbackCheck = async (): Promise<void> => {
    const row = ledgerInsert();
    await expect(
      engine.handle.db.transaction().execute(async (trx) => {
        await insertLedgerRow(trx, row);
        throw new Error('the caller rolls back');
      }),
    ).rejects.toThrow('the caller rolls back');
    await sleep(100);
    expect(outbox('dedupe_key like ?', `%${row.id}%`)).toBe(0);
  };

  /** One ledger row enqueued twice (the write, then the sweep) keeps one row. */
  const dedupeCheck = async (): Promise<void> => {
    const row = ledgerInsert();
    await insertLedgerRow(engine.handle.db, row);
    await enqueueLocalSpend(engine.handle.db, {
      ledgerRowId: row.id,
      orgId: row.orgId,
      userId: row.userId,
      outcome: 'ok',
      vendor: vendorOf(row.modelId),
      modelId: row.modelId,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      costUsd: row.costUsd,
      basis: 'price-table',
      feature: row.feature,
      projectId: null,
      sessionId: null,
      taskId: null,
      at: row.at,
    });
    expect(outbox("kind = 'spend' and payload like ?", `%${row.id}%`)).toBe(1);
  };

  /** An approval's notification keeps an attention row, in its own transaction, and makes a desktop note. */
  const attentionCheck = async (): Promise<void> => {
    const approvalId = randomUUID();
    const services = engine.built.services;
    await engine.handle.db.transaction().execute((trx) =>
      services.hooks.notify(trx, {
        userId: LOCAL_USER_ID,
        orgId: LOCAL_ORG_ID,
        kind: 'review',
        title: 'Approval needed',
        body: 'run_command: npm test',
        subject: { kind: 'approval', id: approvalId },
      }),
    );
    expect(outbox("kind = 'attention' and payload like ?", `%${approvalId}%`)).toBe(1);
  };

  /** The link rows' payloads whose dedupe key or payload matches `like` (committed rows only). */
  const payloadsOf = (where: string, value: string): Readonly<Record<string, unknown>>[] => {
    const reader = new DatabaseSync(join(dir, 'local.db'), { readOnly: true });
    try {
      return (reader.prepare(`select payload from link_outbox where ${where}`).all(value) as { payload: string }[]).map(
        (row) => JSON.parse(row.payload) as Readonly<Record<string, unknown>>,
      );
    } finally {
      reader.close();
    }
  };

  const step = (index: number, name: string, input: unknown, value: unknown): Step => ({
    kind: 'tool',
    index,
    call: { id: `c${String(index)}`, name, input },
    outcome: { ok: true, value },
    decision: 'person',
    durationMs: 5,
  });
  const turnAt = (endedAt: number, steps: readonly Step[]): Turn => ({
    id: randomUUID(),
    sessionId: 'unused',
    status: 'done',
    input: '',
    steps,
    startedAt: endedAt - 1_000,
    endedAt,
    error: null,
  });

  /**
   * P.15/P.5 and C4d.2: a project linked to a hub job. Its rows name the job and its business; a deploy carries the
   * change times of what it shipped; the next deploy with nothing new carries none.
   */
  const linkedCheck = async (): Promise<void> => {
    const services = engine.built.services;
    const db = engine.handle.db;
    const created = await engine.built.app.inject({
      method: 'POST',
      url: '/v1/code/projects',
      payload: { name: `Linked ${randomUUID().slice(0, 6)}`, source: { kind: 'empty' } },
    });
    expect(created.statusCode, created.body).toBeLessThan(300);
    const projectId = (JSON.parse(created.body) as { id: string }).id;
    await linkJob(db, { projectId, launchSiteJobId: 'ls-job-7', businessId: 'biz-1' }, 'hub', services.now());
    const session = { id: randomUUID(), projectId };
    const base = Date.now();
    const sha = randomBytes(20).toString('hex');
    // A commit, then a lane merge, then the deploy that ships them; then a second deploy with nothing new.
    await recordTurnInsights(db, session, turnAt(base, [step(1, 'commit_changes', { message: 'feat: x' }, { sha })]));
    const merged = new Date(base + 60_000).toISOString();
    const deploy = (job: string) =>
      step(1, 'get_deploy_job', { job_id: job }, { id: job, status: 'succeeded', targetId: 'site', version: 'v1' });
    await recordTurnInsights(db, session, turnAt(base + 120_000, [deploy('dj-1')]), [
      { id: `merge:${randomUUID()}`, kind: 'merge', ref: 'lane/x', at: merged },
    ]);
    await recordTurnInsights(db, session, turnAt(base + 240_000, [deploy('dj-2')]));
    const rows = payloadsOf("kind = 'insight' and payload like ?", `%${projectId}%`).map(parseHubInsightPayload);
    expect(rows.length).toBeGreaterThanOrEqual(5);
    for (const row of rows) expect(row).toMatchObject({ launchSiteJobId: 'ls-job-7', hubBusinessId: 'biz-1' });
    const deploys = rows.filter((row) => row.measure === 'deploy');
    expect(deploys.find((row) => row.jobId === 'dj-1')?.changes).toEqual({
      firstChangeAt: new Date(base).toISOString(),
      lastChangeAt: new Date(base).toISOString(),
      mergedAt: merged,
      deployedAt: new Date(base + 120_000).toISOString(),
      commits: 1,
    });
    expect(deploys.find((row) => row.jobId === 'dj-2')?.changes).toEqual({
      firstChangeAt: null,
      lastChangeAt: null,
      mergedAt: null,
      deployedAt: new Date(base + 240_000).toISOString(),
      commits: 0,
    });
    // The project's spend goes to the job's business too (P.8).
    const ledgerRow = { ...ledgerInsert(), projectId };
    await insertLedgerRow(db, ledgerRow);
    const [spend] = payloadsOf("kind = 'spend' and payload like ?", `%${ledgerRow.id}%`);
    expect(spend).toMatchObject({ launchSiteJobId: 'ls-job-7', hubBusinessId: 'biz-1' });
    parseHubSpendPayload(spend);
  };

  /** P.15: a test run recognised from its structured result, whatever the runner is called. */
  const structuredCheck = async (): Promise<void> => {
    const created = await engine.built.app.inject({
      method: 'POST',
      url: '/v1/code/projects',
      payload: { name: `Structured ${randomUUID().slice(0, 6)}`, source: { kind: 'empty' } },
    });
    const projectId = (JSON.parse(created.body) as { id: string }).id;
    const session = { id: randomUUID(), projectId };
    const base = Date.now();
    const run = (command: string, stdout: string, exitCode: number) =>
      step(
        1,
        'run_command',
        { command },
        { exitCode, signal: null, termination: 'exit', stdout, stderr: '', truncated: false, durationMs: 9 },
      );
    const tap = 'TAP version 13\nok 1 - adds\nnot ok 2 - subtracts\nok 3 - divides\n1..3\n';
    const own = turnAt(base, [run('./scripts/check-everything --fast', tap, 1)]);
    const prose = turnAt(base + 1_000, [run('./scripts/hello', 'ok done, nothing to see\n', 0)]);
    const named = turnAt(base + 2_000, [run('pytest -q', '3 passed in 0.1s\n', 0)]);
    for (const turn of [own, prose, named]) await recordTurnInsights(engine.handle.db, session, turn);
    const rows = payloadsOf("kind = 'insight' and payload like ?", `%${projectId}%`)
      .map(parseHubInsightPayload)
      .filter((row) => row.measure === 'test-run');
    const byTurn = (turn: Turn) => rows.filter((row) => row.turnId === turn.id);
    // An unknown runner name, but the output is a TAP report: a test run, with the report's counts and the exit code.
    expect(byTurn(own)).toHaveLength(1);
    expect(byTurn(own)[0]).toMatchObject({
      via: 'command',
      outcome: 'failed',
      exitCode: 1,
      total: 3,
      passed: 2,
      failed: 1,
    });
    // A line that merely starts with "ok" is no report, and the command's name is no runner's: not a test run.
    expect(byTurn(prose)).toHaveLength(0);
    // The name list stays as the fallback: no report printed, the runner's name decides, no counts guessed.
    expect(byTurn(named)).toHaveLength(1);
    expect(byTurn(named)[0]).toMatchObject({ outcome: 'passed', exitCode: 0, total: null, passed: null, failed: null });
  };

  /**
   * C4d.2: the lead-time marks outlive a relaunch. The app is built on a folder, a lane of a project is merged, the
   * app is closed and built again (the lane records are memory: gone), and a deploy then still names the merge.
   */
  const relaunchCheck = async (): Promise<void> => {
    const file = join(dir, 'relaunch.db');
    const open = async (): Promise<InProcess> => {
      const handle = createDb({ url: file });
      await handle.migrate(migrationSources(LOCAL_MODULES));
      const config = loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        DATABASE_URL: `sqlite:${file}`,
        SERVER_SECRET: 'app-secret-of-this-folder-0123456789abcdef',
        MAIL_DRIVER: 'memory',
        JOBS_ENABLED: 'false',
        RATE_LIMIT_PER_MINUTE: '0',
        RATE_LIMIT_AUTH_PER_MINUTE: '0',
        STORAGE_LOCAL_DIR: join(dir, 'relaunch-storage'),
        PROJECTS_ROOT: join(dir, 'relaunch-projects'),
        LLM_MODELS: 'fake/echo',
        LOCAL_SANDBOX: 'off',
      });
      const built = buildApp({ config, database: handle, modules: LOCAL_MODULES });
      await built.app.ready();
      return { built, handle };
    };
    const lane = (projectId: string, id: string) => ({
      id,
      projectId,
      title: id,
      branch: `lane/${id}`,
      base: 'main',
      baseCommit: 'a'.repeat(40),
      tree: { path: `/tmp/${id}`, machineId: null },
      workers: [],
      openedBy: null,
      mode: 'ask' as const,
      claims: [],
      status: 'ready' as const,
      dependsOn: [],
      lastTest: null,
      createdAt: 1,
      updatedAt: 1,
      endedAt: null,
      treeRemoved: false,
      version: 0,
    });
    const first = await open();
    const services = first.built.services;
    const principal = await localPrincipal(services.db, services.now());
    const made = async (name: string): Promise<string> =>
      (
        JSON.parse(
          (
            await first.built.app.inject({
              method: 'POST',
              url: '/v1/code/projects',
              payload: { name: `${name} ${randomUUID().slice(0, 6)}`, source: { kind: 'empty' } },
            })
          ).body,
        ) as { id: string }
      ).id;
    const merged = await made('Merged');
    const closed = await made('Closed');
    const mergedAt = Date.now() - 30_000;
    for (const [projectId, status] of [
      [merged, 'merged'],
      [closed, 'abandoned'],
    ] as const) {
      const project = await openForCode(services.db, services, principal, projectId, 'read');
      const { store } = await laneWorkspacesOf(services).lanes(project);
      const id = `lane-${randomUUID().slice(0, 8)}`;
      await store.insert(lane(projectId, id));
      await store.replace({ ...lane(projectId, id), status, endedAt: mergedAt }, 0);
    }
    // The mark is written as the merge happens (not awaited by the merge): wait until it is committed.
    await sleep(400);
    await first.built.app.close();
    await first.handle.close();
    const second = await open();
    try {
      const at = new Date().toISOString();
      const afterMerge = await deployChanges(second.handle.db, merged, 'dj-relaunch', at);
      expect(afterMerge.mergedAt).toBe(new Date(mergedAt).toISOString());
      // Negative control: a lane closed (not merged) before the restart leaves no merge time.
      const afterClose = await deployChanges(second.handle.db, closed, 'dj-relaunch', at);
      expect(afterClose.mergedAt).toBeNull();
    } finally {
      await second.built.app.close();
      await second.handle.close();
    }
  };

  it('the real rules pass every check', async () => {
    await rollbackCheck();
    await dedupeCheck();
    await attentionCheck();
    await linkedCheck();
    await structuredCheck();
    await relaunchCheck();
  });

  it('the desktop channel delivers an approval as a desktop note (through the seam)', async () => {
    const services = engine.built.services;
    const approvalId = randomUUID();
    await engine.handle.db.transaction().execute((trx) =>
      services.hooks.notify(trx, {
        userId: LOCAL_USER_ID,
        orgId: LOCAL_ORG_ID,
        kind: 'review',
        title: 'Approval needed',
        body: 'deploy v1 to site',
        subject: { kind: 'approval', id: approvalId },
      }),
    );
    // The job the notification queued for the desktop channel (JOBS_ENABLED is off here: run it as the worker would).
    const reader = new DatabaseSync(join(dir, 'local.db'), { readOnly: true });
    const job = reader
      .prepare(
        `select payload from jobs where type = 'notifications.deliver' and payload like '%"desktop"%' order by run_at desc limit 1`,
      )
      .get() as { payload: string } | undefined;
    reader.close();
    expect(job, 'a desktop delivery was queued').toBeDefined();
    const queued = JSON.parse(job?.payload ?? '{}') as { notificationId: string; channel: string };
    const { deliver } = await import('../notifications/service.ts');
    await deliver(services, queued);
    expect(notes).toContainEqual({
      id: `notification:${queued.notificationId}`,
      category: 'approval',
      title: 'Approval needed',
      body: 'deploy v1 to site',
    });
  });

  it('mutant: the spend row written outside the ledger transaction — caught', async () => {
    const root = engine.handle.db;
    await underMutant(
      {
        within: (_trx, write) => {
          setImmediate(() => void write(root).catch(() => undefined));
          return Promise.resolve(true);
        },
      },
      rollbackCheck,
    );
  });

  it('mutant: a dedupe key per attempt instead of per event — caught', async () => {
    await underMutant({ dedupeKey: (kind, eventId) => `${kind}:${eventId}:${randomUUID()}` }, dedupeCheck);
  });

  it('mutant: attention not forwarded — caught', async () => {
    await underMutant({ forwardAttention: () => false }, attentionCheck);
  });

  it('mutant: the structured result ignored — caught', async () => {
    await underMutant({ structuredTestSignal: () => false }, structuredCheck);
  });

  it('mutant: a lane merge kept only at the turn end, not when it happens — caught', async () => {
    await underMutant({ keepMergeAtMerge: () => false }, relaunchCheck);
  });

  it('mutant: a linked project’s rows land unlinked — caught', async () => {
    await underMutant({ stampJob: () => false }, linkedCheck);
  });
});
