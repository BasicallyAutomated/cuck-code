/**
 * L.6 proof: workflows, the durable queue, the triggers, the attention inbox and the spend tripwire in the REAL local
 * app (server/main.ts, a fresh SQLite app folder, the environment the desktop app gives it), each launch
 * its own Node process:
 *
 *   race      two workers, each its own process and SQLite connection, race for ONE queued run: exactly one claims it
 *             (the claim is one `update … returning`), ten rounds
 *   kill      an engine SIGKILLed mid-run (step 2 of 6) is relaunched: the run is reclaimed once its lease expires,
 *             resumes from its checkpoint, and finishes once: every step's effect exactly once, never run to the end
 *             twice (./testing/local-queue-child.ts: the engine as main.ts starts it, plus a slow kind of work)
 *   webhook   a webhook trigger made before a relaunch takes a webhook signed with its secret AFTER it (the app secret
 *             persists in the vault, L.2): 202, and its run makes the notification output; a bad signature is 401 and
 *             fires nothing; the same webhook id again is 409
 *   sandbox   a workflow's code and its check run in a sandbox on this machine: the project folder at /work is
 *             writable, the rest of the machine is not (a write to the app folder is refused); with LOCAL_SANDBOX=off
 *             the workflow is refused (it never runs generated code unsandboxed), so the check is not vacuous
 *   inbox     a turn in Ask mode parks on its permission prompt, filed as an approval: the attention inbox lists it
 *   tripwire  with the app's spend over its limit (the floor at $0/h: any priced call is over it), the minute check
 *             trips the wire: the session's live turn is stopped, the inbox holds the tripwire's item, and resuming
 *             re-arms it
 *
 * Negative control: the engine without the L.6 modules in LOCAL_MODULES fails every check. Mutants: a claim that reads
 * then takes by id (two workers both get the run) and an unchecked webhook signature (a bad one is accepted) are each
 * caught.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApprovalRequest,
  AttentionInbox,
  CodeAutomations,
  CodeSession,
  CodeWorkflow,
  CodeWorkflowRun,
  CreatedCodeTrigger,
  CursorPage,
  SpendTripwireStatus,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import { startStandInVendor, type StandInVendor, type VendorTurn } from '../../../tests/e2e/code.agent-real.vendor.ts';
import { ENV_ACCOUNT_IDS } from '../accounts/env-accounts.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { sandboxTool } from '../sessions/local-sandbox.ts';
import { signOutgoing } from '../triggers/signing.ts';

const SERVER_ROOT = join(import.meta.dirname, '..', '..');
const MAIN = join(SERVER_ROOT, 'main.ts');
const CHILD = join(import.meta.dirname, 'testing', 'local-queue-child.ts');
const CLAIMER = join(import.meta.dirname, 'testing', 'queue-claimer.ts');
const BOOT_MS = 60_000;
const WAIT_MS = 60_000;
/** The tripwire checks once a minute (server/features/spend-tripwire/module.ts): a trip is seen within two. */
const TRIP_MS = 150_000;
const KEY = `sk-l6-${randomBytes(12).toString('hex')}`;
/** The L.6 modules (the negative control takes them out). */
const L6 = [
  'workflows',
  'work-queue',
  'triggers',
  'done-definitions',
  'attention',
  'briefs',
  'supervisor',
  'spend-tripwire',
  'check-budget',
];

interface Launcher {
  readonly script: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}
const REAL: Launcher = { script: MAIN, args: [] };
const SLOW = (extra: Readonly<Record<string, string>> = {}): Launcher => ({
  script: CHILD,
  args: ['--slow', '6'],
  env: { L6_LEASE_MS: '1500', L6_SWEEP_MS: '300', L6_POLL_MS: '200', ...extra },
});

interface Engine {
  readonly port: number;
  readonly token: string;
  readonly child: ChildProcess;
  readonly exited: Promise<number | string | null>;
}

const running = new Set<ChildProcess>();
/** What the engines wrote on stderr (warnings and errors at LOG_LEVEL=warn), shown when a check fails. */
const logs: string[] = [];

function launch(launcher: Launcher, dir: string, vendor: StandInVendor): Promise<Engine> {
  const token = randomBytes(32).toString('hex');
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [launcher.script, ...launcher.args], {
      env: {
        PATH: process.env['PATH'],
        HOME: dir,
        HOST: '127.0.0.1',
        PORT: '0',
        LOCAL_TOKEN: token,
        DATABASE_URL: `sqlite:${join(dir, 'cuck.db')}`,
        PROJECTS_ROOT: join(dir, 'projects'),
        NODE_ENV: 'production',
        MIGRATE_ON_START: 'true',
        LOG_LEVEL: 'warn',
        LAN_PORT: '0',
        LOCAL_VAULT_STORE: 'file',
        OPENAI_API_KEY: KEY,
        OPENAI_BASE_URL: vendor.baseUrl,
        ...launcher.env,
      },
      cwd: SERVER_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.add(child);
    const exited = new Promise<number | string | null>((resolve) =>
      child.once('exit', (code, signal) => {
        running.delete(child);
        resolve(code ?? signal);
      }),
    );
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`no engine-ready line within ${String(BOOT_MS)} ms: ${err.slice(-2000)}`));
    }, BOOT_MS);
    child.stderr.on('data', (chunk: Buffer) => {
      err += chunk.toString('utf8');
      logs.push(chunk.toString('utf8'));
    });
    void exited.then(() => {
      clearTimeout(timer);
      fail(new Error(`the engine exited before it was ready: ${err.slice(-2000)}`));
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      logs.push(`${line}\n`);
      const match = /^engine-ready port=(\d+)\s*$/.exec(line);
      if (match === null) return;
      clearTimeout(timer);
      done({ port: Number(match[1]), token, child, exited });
    });
  });
}

async function stop(engine: Engine, signal: NodeJS.Signals = 'SIGTERM'): Promise<void> {
  if (engine.child.exitCode === null && engine.child.signalCode === null) engine.child.kill(signal);
  await engine.exited;
}

interface Answer {
  readonly status: number;
  readonly text: string;
}

async function raw(engine: Engine, method: string, path: string, body?: unknown): Promise<Answer> {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}${path}`, {
    method,
    // A request the engine never answers is a failure that names itself, not a hung world.
    signal: AbortSignal.timeout(30_000),
    headers: {
      authorization: `Bearer ${engine.token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, text: await response.text() };
}

async function call<T>(engine: Engine, method: string, path: string, body?: unknown): Promise<T> {
  const answer = await raw(engine, method, path, body).catch((error: unknown) => {
    throw new Error(`${method} ${path}: ${(error as Error).message}`);
  });
  if (answer.status !== 200)
    throw new Error(`${method} ${path}: ${String(answer.status)} ${answer.text.slice(0, 400)}`);
  return (answer.text === '' ? null : JSON.parse(answer.text)) as T;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until<T>(what: string, probe: () => Promise<T | null> | T | null, ms = WAIT_MS): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}

/** The app's database from outside the engine (WAL: a second connection reads and writes beside it). */
function withDb<T>(dir: string, fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(dir, 'cuck.db'), { timeout: 10_000 });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

/** Queues a run of `kind` for the local person, straight into `work_runs` (what a trigger or a session does). */
function enqueueRun(dir: string, projectId: string, kind: 'subagent'): string {
  const id = randomUUID();
  const at = new Date().toISOString();
  const work = { kind, sessionId: randomUUID(), parentSessionId: randomUUID() };
  withDb(dir, (db) =>
    db
      .prepare(
        `insert into work_runs (id, user_id, org_id, project_id, work, state, ledger, budget, priority, attempts,
           enqueued_at, updated_at) values (?, ?, ?, ?, ?, 'queued', ?, ?, 0, 0, ?, ?)`,
      )
      .run(
        id,
        LOCAL_USER_ID,
        LOCAL_ORG_ID,
        projectId,
        JSON.stringify(work),
        JSON.stringify({ kind: 'project', projectId }),
        JSON.stringify({ maxCostUsd: null, maxWallMs: null }),
        at,
        at,
      ),
  );
  return id;
}

interface RunRow {
  readonly state: string;
  readonly attempts: number;
  readonly holder: string | null;
}
const runRow = (dir: string, id: string): RunRow | undefined =>
  withDb(
    dir,
    (db) =>
      db.prepare('select state, attempts, holder from work_runs where id = ?').get(id) as unknown as RunRow | undefined,
  );

interface Claimer {
  readonly lines: Interface;
  readonly child: ChildProcess;
  next(): Promise<string>;
  send(line: string): void;
}

function claimer(dir: string, holder: string, naive: boolean): Claimer {
  const child = spawn(process.execPath, [CLAIMER, join(dir, 'cuck.db'), holder, ...(naive ? ['--naive'] : [])], {
    cwd: SERVER_ROOT,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  running.add(child);
  child.once('exit', () => running.delete(child));
  const lines = createInterface({ input: child.stdout });
  const queue: string[] = [];
  const waiters: ((line: string) => void)[] = [];
  lines.on('line', (line) => {
    const waiter = waiters.shift();
    if (waiter === undefined) queue.push(line);
    else waiter(line);
  });
  return {
    lines,
    child,
    next: () =>
      new Promise((resolve, reject) => {
        const ready = queue.shift();
        if (ready !== undefined) {
          resolve(ready);
          return;
        }
        const timer = setTimeout(() => {
          reject(new Error(`claimer ${holder} said nothing`));
        }, WAIT_MS);
        waiters.push((line) => {
          clearTimeout(timer);
          resolve(line);
        });
      }),
    send: (line) => child.stdin.write(`${line}\n`),
  };
}

/** One round of the race: two workers, one queued run; answers how many workers got it. */
async function raceOnce(dir: string, projectId: string, naive: boolean): Promise<{ claims: number; run: string }> {
  const run = enqueueRun(dir, projectId, 'subagent');
  const workers = [claimer(dir, `a-${run}`, naive), claimer(dir, `b-${run}`, naive)];
  for (const worker of workers) expect(await worker.next()).toBe('ready');
  for (const worker of workers) worker.send('go');
  if (naive) {
    // Both read the same next run before either takes it: the interleaving a non-atomic claim loses.
    for (const worker of workers) expect(await worker.next()).toBe('selected');
    for (const worker of workers) worker.send('go2');
  }
  const got = await Promise.all(workers.map(async (worker) => JSON.parse(await worker.next()) as { claimed: string }));
  // Leave nothing claimable behind for the next round or launch.
  withDb(dir, (db) =>
    db
      .prepare(
        "update work_runs set state = 'failed', holder = null, lease_expires_at = null, error = 'race round' where id = ?",
      )
      .run(run),
  );
  return { claims: got.filter((answer) => answer.claimed === run).length, run };
}

/** The folder of the project whose tree holds `name` (the app puts it somewhere under PROJECTS_ROOT). */
function findFile(root: string, name: string, depth = 7): string | null {
  if (!existsSync(root)) return null;
  if (existsSync(join(root, name))) return join(root, name);
  if (depth === 0) return null;
  for (const entry of readdirSync(root)) {
    const full = join(root, entry);
    if (statSync(full).isDirectory()) {
      const found = findFile(full, name, depth - 1);
      if (found !== null) return found;
    }
  }
  return null;
}

async function* replyEvents(engine: Engine, sessionId: string, content: string, signal: AbortSignal) {
  const response = await fetch(`http://127.0.0.1:${String(engine.port)}/v1/code/sessions/${sessionId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${engine.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ clientMessageId: `${sessionId}-q`, assistantClientMessageId: `${sessionId}-a`, content }),
    signal,
  });
  if (response.status !== 200 || response.body === null) throw new Error(`send: ${String(response.status)}`);
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      if (line.startsWith('data: ')) yield JSON.parse(line.slice(6)) as StreamEvent;
      newline = buffer.indexOf('\n');
    }
  }
}

/**
 * The workflow the sandbox check saves: its pass writes into /work and tries two places outside it (the app folder,
 * under the machine's /tmp, and the repository's own folder, which the sandbox shows read-only); one check runs.
 */
const sandboxScript = (outside: readonly string[]) => `import { writeFileSync } from 'node:fs';
export default async function (wf) {
  writeFileSync('/work/l6-pass.txt', 'pass');
  const escaped = [];
  for (const path of ${JSON.stringify(outside)}) {
    try { writeFileSync(path, 'escaped'); escaped.push(path); } catch {}
  }
  const check = await wf.verify('where', ['sh', '-c', 'pwd; echo check > /work/l6-check.txt; (echo x > ${outside[1] ?? ''}.check && echo WROTE) || echo REFUSED']);
  return { escaped, check: check.output, ok: check.ok };
}
`;

interface Outcome {
  readonly failures: string[];
}

/** The six checks against `launcher` (the real engine, the negative control or a mutant), on a fresh app folder. */
async function world(
  launcher: Launcher,
  checks: ReadonlySet<'race' | 'kill' | 'webhook' | 'sandbox' | 'inbox' | 'tripwire'>,
  options: { readonly naiveClaim?: boolean; readonly slow?: Launcher } = {},
): Promise<Outcome> {
  const failures: string[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'local-queue-'));
  const outside = join(dir, 'outside.txt');
  const repoOutside = join(SERVER_ROOT, `.l6-escape-${randomBytes(6).toString('hex')}`);
  const holdTurn = { release: (): void => undefined };
  const held = new Promise<void>((resolve) => {
    holdTurn.release = resolve;
  });
  // A turn asks for one command (Ask mode: a permission prompt), and is held there until the test lets it go.
  const vendor = await startStandInVendor((turn: VendorTurn) =>
    turn.results === 0 ? { calls: [{ name: 'run_command', args: { command: 'true' } }] } : { text: 'done' },
  );
  vendor.holdWhen((turn) => (turn.results > 0 ? held : null));
  const engines: Engine[] = [];
  const boot = async (which: Launcher): Promise<Engine> => {
    const engine = await launch(which, dir, vendor);
    engines.push(engine);
    return engine;
  };
  const started = Date.now();
  const check = async (name: string, fn: () => Promise<void>) => {
    // Where the world is, for a run that times out (vitest prints a test's stderr).
    process.stderr.write(`[l6 +${String(Math.round((Date.now() - started) / 1000))}s] ${name}\n`);
    try {
      await fn();
    } catch (error) {
      failures.push(`${name}: ${(error as Error).message}`);
    }
  };
  try {
    let engine = await boot(launcher);
    const project = await call<{ id: string }>(engine, 'POST', '/v1/code/projects', {
      name: 'Queue',
      source: { kind: 'empty' },
    });
    const made: { hook: CreatedCodeTrigger | null; session: CodeSession | null } = { hook: null, session: null };
    await check('webhook (create)', async () => {
      made.hook = await call<CreatedCodeTrigger>(engine, 'POST', `/v1/code/projects/${project.id}/automations`, {
        name: 'Hook',
        source: { kind: 'webhook' },
        action: { prompt: null, mode: 'plan', outputs: [{ kind: 'notification' }] },
        startIn: 'live',
      });
    });

    if (checks.has('sandbox')) {
      await check('sandbox', async () => {
        const saved = await call<CodeWorkflow>(engine, 'POST', `/v1/code/projects/${project.id}/workflows`, {
          name: 'where',
          description: 'Writes into the project and tries the app folder, then runs one check.',
          source: sandboxScript([outside, repoOutside]),
          note: 'the first version of it',
        });
        const run = await call<CodeWorkflowRun>(
          engine,
          'POST',
          `/v1/code/projects/${project.id}/workflows/${saved.id}/runs`,
          {},
        );
        expect(run.status, JSON.stringify(run)).toBe('done');
        const result = JSON.parse(run.result ?? 'null') as { escaped: string[]; check: string; ok: boolean };
        expect(result.escaped, 'no write outside the project landed').toEqual([]);
        expect(result.ok).toBe(true);
        expect(result.check).toContain('/work');
        expect(result.check).toContain('REFUSED');
        expect(existsSync(outside)).toBe(false);
        expect(existsSync(repoOutside)).toBe(false);
        expect(existsSync(`${repoOutside}.check`)).toBe(false);
        const pass = findFile(join(dir, 'projects'), 'l6-pass.txt');
        expect(pass, 'the pass wrote into the project folder').not.toBeNull();
        expect(findFile(join(dir, 'projects'), 'l6-check.txt')).not.toBeNull();
        expect(readFileSync(pass ?? '', 'utf8')).toBe('pass');
      });
    }
    await stop(engine);

    if (checks.has('race')) {
      await check('race', async () => {
        for (let round = 0; round < 10; round += 1) {
          const { claims, run } = await raceOnce(dir, project.id, options.naiveClaim === true);
          expect(claims, `round ${String(round)}: workers that took run ${run}`).toBe(1);
          expect(runRow(dir, run)?.attempts).toBe(1);
        }
      });
    }

    if (checks.has('kill')) {
      await check('kill', async () => {
        const slow = options.slow ?? SLOW();
        engine = await boot(slow);
        const run = enqueueRun(dir, project.id, 'subagent');
        const effects = () =>
          withDb(dir, (db) => {
            try {
              return db.prepare('select step, pid from l6_queue_effects where run_id = ? order by step').all(run) as {
                step: number;
                pid: number;
              }[];
            } catch {
              return [];
            }
          });
        await until('step 2 of the slow run', () => (effects().length >= 2 ? true : null));
        await stop(engine, 'SIGKILL');
        const left = runRow(dir, run);
        expect(left?.state, 'the killed engine left its run claimed').toBe('running');
        engine = await boot(slow);
        await until('the reclaimed run to finish', () => (runRow(dir, run)?.state === 'done' ? true : null));
        const steps = effects();
        expect(
          steps.map((row) => row.step),
          'every step once',
        ).toEqual([1, 2, 3, 4, 5, 6]);
        expect(new Set(steps.map((row) => row.pid)).size, 'finished by the relaunched engine').toBe(2);
        expect(runRow(dir, run)?.attempts, 'claimed twice: once by each engine').toBe(2);
        await stop(engine);
      });
    }

    // The relaunch: the vault's app secret opens the trigger's sealed secret again.
    engine = await boot(launcher);
    if (checks.has('webhook')) {
      await check('webhook', async () => {
        const trigger = made.hook;
        if (trigger === null) throw new Error('no webhook trigger');
        const post = async (id: string, body: string, secret: string) => {
          const headers = signOutgoing(secret, id, body, Date.now());
          const response = await fetch(`http://127.0.0.1:${String(engine.port)}${trigger.hookUrl ?? ''}`, {
            method: 'POST',
            headers: { ...headers, 'content-type': 'application/json' },
            body,
          });
          return response.status;
        };
        const forged = `whsec_${randomBytes(24).toString('base64')}`;
        expect(await post(`msg_${randomUUID()}`, '{"forged":true}', forged), 'a bad signature').toBe(401);
        const id = `msg_${randomUUID()}`;
        expect(await post(id, '{"build":"green"}', trigger.secret), 'signed with its secret').toBe(202);
        expect(await post(id, '{"build":"green"}', trigger.secret), 'the same webhook id again').toBe(409);
        const outputs = await until('the firing to make its output', async () => {
          const automations = await call<CodeAutomations>(engine, 'GET', `/v1/code/projects/${project.id}/automations`);
          return automations.outputs.length > 0 ? automations : null;
        });
        expect(outputs.outputs.map((output) => output.kind)).toEqual(['notification']);
        const firings = withDb(dir, (db) => db.prepare('select count(*) as n from automation_firings').get()) as {
          n: number;
        };
        expect(firings.n, 'only the signed webhook fired').toBe(1);
      });
    }

    if (checks.has('inbox') || checks.has('tripwire')) {
      const controller = new AbortController();
      // Set inside the check: the cast keeps TypeScript from narrowing it to its first value.
      let stream = null as Promise<StreamEvent[]> | null;
      await check('inbox', async () => {
        await call(engine, 'PUT', '/v1/ai-pools', {
          level: 'person',
          ownerId: LOCAL_USER_ID,
          accountIds: [ENV_ACCOUNT_IDS['openai-compatible']],
          borrowFrom: null,
        });
        await call(engine, 'PUT', '/v1/models/chains', {
          role: 'coder',
          featureKey: null,
          entries: [{ modelId: 'openai/gpt-5-mini', requires: ['tools'] }],
        });
        const opened = await call<CodeSession>(engine, 'POST', `/v1/code/projects/${project.id}/sessions`, {
          toolHost: 'server',
          permissionMode: 'ask',
        });
        made.session = opened;
        stream = (async () => {
          const seen: StreamEvent[] = [];
          try {
            for await (const event of replyEvents(engine, opened.id, 'run it', controller.signal)) seen.push(event);
          } catch {
            // Aborted at the end of the world.
          }
          return seen;
        })();
        const approval = await until('the prompt filed as an approval', async () => {
          const page = await call<CursorPage<ApprovalRequest>>(engine, 'GET', '/v1/approvals?state=pending&limit=50');
          return page.data[0] ?? null;
        });
        const inbox = await call<AttentionInbox>(engine, 'GET', '/v1/attention');
        const item = inbox.items.find((entry) => entry.partId === approval.id);
        expect(item, `the inbox lists the parked approval: ${JSON.stringify(inbox.items)}`).toBeDefined();
        expect(item?.kind).toBe('permission');
        expect(inbox.badge.unread).toBeGreaterThan(0);
      });
      if (checks.has('tripwire')) {
        await check('tripwire', async () => {
          const opened = made.session;
          if (opened === null) throw new Error('no session');
          // The app's limit: any spend at all is over it.
          await call(engine, 'PUT', '/v1/spend-tripwire', {
            enabled: true,
            floorUsdPerHour: 0,
            factor: 1.5,
            windowMinutes: 10,
            baselineHours: 24,
          });
          let last: SpendTripwireStatus | null = null;
          const tripped = await until(
            'the wire to trip',
            async () => {
              last = await call<SpendTripwireStatus>(engine, 'GET', '/v1/spend-tripwire');
              return last.state === 'tripped' ? last : null;
            },
            TRIP_MS,
          ).catch((error: unknown) => {
            const ledger = withDb(dir, (db) => db.prepare('select org_id, cost_usd, created_at from ai_ledger').all());
            throw new Error(
              `${(error as Error).message}; status ${JSON.stringify(last)}; ledger ${JSON.stringify(ledger)}; log ${logs
                .join('')
                .slice(-3000)}`,
            );
          });
          // The status rounds to cents an hour: the ledger itself says the app spent something.
          const spent = withDb(dir, (db) => db.prepare('select sum(cost_usd) as usd from ai_ledger').get()) as {
            usd: number | null;
          };
          expect(spent.usd ?? 0, 'the app spent over its limit').toBeGreaterThan(0);
          expect(tripped.trip).not.toBeNull();
          const stopped = await until('the live turn to stop', async () => {
            const current = await call<CodeSession>(engine, 'GET', `/v1/code/sessions/${opened.id}`);
            return current.status === 'running' || current.status === 'waiting' ? null : current;
          });
          expect(stopped.status).not.toBe('running');
          const inbox = await call<AttentionInbox>(engine, 'GET', '/v1/attention?kind=spend_tripwire');
          expect(inbox.items.length, 'the tripwire filed its inbox item').toBe(1);
          expect(inbox.items[0]?.urgency).toBe('high');
          const resumed = await call<SpendTripwireStatus>(engine, 'POST', '/v1/spend-tripwire/resume');
          expect(resumed.state).toBe('armed');
        });
      }
      holdTurn.release();
      controller.abort();
      await stream;
    }
    await stop(engine);
  } catch (error) {
    failures.push(`world: ${(error as Error).message}`);
  } finally {
    holdTurn.release();
    for (const engine of engines) await stop(engine, 'SIGKILL');
    await vendor.close();
    await rm(dir, { recursive: true, force: true });
    await rm(repoOutside, { force: true });
    await rm(`${repoOutside}.check`, { force: true });
  }
  return { failures };
}

/** The workflow on a machine whose commands run directly: refused, never run unsandboxed. */
async function directWorld(): Promise<CodeWorkflowRun | Answer> {
  const dir = await mkdtemp(join(tmpdir(), 'local-queue-direct-'));
  const vendor = await startStandInVendor(() => ({ text: 'unused' }));
  let engine: Engine | null = null;
  try {
    engine = await launch({ script: MAIN, args: [], env: { LOCAL_SANDBOX: 'off' } }, dir, vendor);
    const project = await call<{ id: string }>(engine, 'POST', '/v1/code/projects', {
      name: 'Direct',
      source: { kind: 'empty' },
    });
    const saved = await call<CodeWorkflow>(engine, 'POST', `/v1/code/projects/${project.id}/workflows`, {
      name: 'where',
      description: 'Writes into the project and tries the app folder, then runs one check.',
      source: sandboxScript([join(dir, 'outside.txt')]),
      note: 'the first version of it',
    });
    const answer = await raw(engine, 'POST', `/v1/code/projects/${project.id}/workflows/${saved.id}/runs`, {});
    return answer.status === 200 ? (JSON.parse(answer.text) as CodeWorkflowRun) : answer;
  } finally {
    if (engine !== null) await stop(engine);
    await vendor.close();
    await rm(dir, { recursive: true, force: true });
  }
}

describe('L.6: workflows, the queue, triggers, the inbox and the tripwire in the local app', () => {
  beforeAll(async () => {
    expect(await sandboxTool(), 'this machine must make the bubblewrap sandbox for the sandbox check').not.toBeNull();
  });
  afterAll(() => {
    for (const child of running) child.kill('SIGKILL');
  });

  it('the real engine passes every check', { timeout: 420_000 }, async () => {
    const outcome = await world(REAL, new Set(['race', 'kill', 'webhook', 'sandbox', 'inbox', 'tripwire']));
    expect(outcome.failures).toEqual([]);
  });

  it('with LOCAL_SANDBOX=off a workflow is refused, not run unsandboxed', { timeout: 120_000 }, async () => {
    const text = JSON.stringify(await directWorld());
    expect(text).toContain('only in a sandbox');
    expect(text).not.toContain('"status":"done"');
  });

  it('negative control: without the L.6 modules every check fails', { timeout: 240_000 }, async () => {
    const without: Launcher = { script: CHILD, args: ['--without', L6.join(',')] };
    const outcome = await world(without, new Set(['race', 'kill', 'webhook', 'sandbox', 'inbox', 'tripwire']), {
      slow: { ...SLOW(), args: ['--slow', '6', '--without', L6.join(',')] },
    });
    for (const name of ['race', 'kill', 'webhook', 'sandbox', 'inbox']) {
      expect(
        outcome.failures.some((failure) => failure.startsWith(`${name}:`) || failure.startsWith('world:')),
        `${name} fails without the modules: ${JSON.stringify(outcome.failures)}`,
      ).toBe(true);
    }
  });

  it('mutant: a claim that reads, then takes by id, gives one run to both workers', { timeout: 180_000 }, async () => {
    const outcome = await world(REAL, new Set(['race']), { naiveClaim: true });
    expect(outcome.failures.some((failure) => failure.startsWith('race:'))).toBe(true);
  });

  it('mutant: an unchecked webhook signature lets a forged webhook fire', { timeout: 180_000 }, async () => {
    const mutant: Launcher = { script: CHILD, args: ['--mutant', 'signatureUnchecked'] };
    const outcome = await world(mutant, new Set(['webhook']));
    expect(outcome.failures.some((failure) => failure.startsWith('webhook:'))).toBe(true);
  });
});
