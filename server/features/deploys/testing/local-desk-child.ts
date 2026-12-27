/**
 * One launch of the local engine for the L.9 proof (../verify-local-desk.test.ts), configured exactly as
 * server/main.ts configures it (`withLocalAppSecret(loadConfig())`, `startServer(config, LOCAL_MODULES)`, the
 * `engine-ready port=<n>` line), plus a stand-in for the in-process engine's sessions, which are not in local mode yet
 * (L.4 part 3): it attaches the session port the engine will attach (`deploysOf(services).attach`), and runs, from one
 * JSON line on stdin each:
 *
 *   {"op":"request","id":…,"sessionId":…,"targetId":…,"version":…,"why":…}   a turn of the session opens and its
 *        `request_deploy` call reaches the desk; prints {"id":…,"answer":…}. The turn stays open until "end".
 *   {"op":"end","sessionId":…}                                                 the turn ends (the card stays)
 *   {"op":"engine","id":…,"projectId":…,"binary":…}                            one Claude Code run (the stand-in
 *        binary) as the local person, one message; prints {"id":…,"summary":…,"rows":[…]} with the ledger rows it wrote
 *
 * Every notice the desk posts in a session prints as {"notice":{"sessionId":…,"text":…}}. `--mutant=cardBypassed`
 * sets the desk's proof seam before the app starts (the mutant must be caught).
 */
import { createInterface } from 'node:readline';
import { personPressLine } from '../../../core/auth/person-press.ts';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { sql } from 'kysely';
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { sealingKey } from '../../accounts/context.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import { enginesRoot } from '../../engines/accounts.ts';
import { startEngineRun } from '../../engines/run.ts';
import { LOCAL_MODULES } from '../../index.ts';
import { deploysOf, localDeploySeams } from '../local.ts';

const out = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
};

if (process.argv.includes('--mutant=cardBypassed')) localDeploySeams.mutant = 'cardBypassed';

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, LOCAL_MODULES);
exitOnSignals(server);
const services = server.built.services;

const runs = new Map<string, { readonly runKey: string; readonly abort: AbortController }>();
let turns = 0;
deploysOf(services).attach({
  runOf: (sessionId) => runs.get(sessionId)?.runKey ?? null,
  notice(sessionId, text) {
    out({ notice: { sessionId, text } });
    return Promise.resolve();
  },
});

async function engineRun(id: string, projectId: string, binary: string): Promise<void> {
  const root = join(config.PROJECTS_ROOT, `engine-run-${String(Date.now())}`);
  await mkdir(root, { recursive: true });
  const sessionId = `session-${projectId.slice(0, 8)}`;
  let costed: (() => void) | null = null;
  const run = await startEngineRun(
    {
      // Local mode: one person, no row-level security; the system handle is that person's database.
      env: { db: services.db, key: sealingKey(services), now: services.now },
      actor: { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' },
      accountsRoot: enginesRoot(services),
      binaries: { 'claude-code': binary, opencode: 'opencode' },
      costs: (base) => ({
        async record(cost) {
          await base.record(cost);
          costed?.();
        },
      }),
    },
    {
      engine: 'claude-code',
      projectId,
      sessionId,
      root,
      mode: 'ask',
      modelId: null,
      resumeId: null,
      context: { kind: 'session', projectId, sessionId },
    },
    {
      sink: { text: () => undefined, tool: () => undefined, card: () => undefined },
      decide: () => Promise.resolve('allow_once'),
    },
    new AbortController().signal,
  );
  const reported = new Promise<void>((resolve) => {
    costed = resolve;
    setTimeout(resolve, 10_000).unref();
  });
  await run.port.send(run.handle, 'hello');
  await reported;
  await run.port.stop(run.handle, { force: false }).catch(() => undefined);
  const summary = await Promise.race([
    run.done,
    new Promise<null>((resolve) =>
      setTimeout(() => {
        resolve(null);
      }, 8_000).unref(),
    ),
  ]);
  const rows = await sql<
    Record<string, unknown>
  >`select reported_by, billed, cost_usd, account_id, feature, input_tokens,
      session_id from ai_ledger where project_id = ${projectId} and feature like 'engine.%'`.execute(services.db);
  out({ id, summary, rows: rows.rows });
}

createInterface({ input: process.stdin }).on('line', (line) => {
  void (async () => {
    const command = JSON.parse(line) as Record<string, string>;
    const id = command['id'] ?? '';
    try {
      if (command['op'] === 'request') {
        const sessionId = command['sessionId'] ?? '';
        turns += 1;
        const turn = { runKey: `run-${String(turns)}`, abort: new AbortController() };
        runs.set(sessionId, turn);
        const access = deploysOf(services).access();
        const answer =
          access === null
            ? { status: 'no-desk' }
            : await access.request(
                {
                  sessionId,
                  targetId: command['targetId'] ?? '',
                  version: command['version'] ?? '',
                  why: command['why'] ?? '',
                },
                turn.abort.signal,
              );
        out({ id, answer });
      } else if (command['op'] === 'end') {
        const sessionId = command['sessionId'] ?? '';
        runs.get(sessionId)?.abort.abort();
        runs.delete(sessionId);
        out({ id, ended: sessionId });
      } else if (command['op'] === 'engine') {
        await engineRun(id, command['projectId'] ?? '', command['binary'] ?? '');
      }
    } catch (error) {
      out({ id, error: error instanceof Error ? error.message : String(error) });
    }
  })();
});

// The window's press key, said on this pipe as server/main.ts says it to the desktop app (core/auth/person-press.ts).
process.stdout.write(`${personPressLine()}\n`);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
