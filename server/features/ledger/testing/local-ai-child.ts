/**
 * One launch of the local engine for the L.4 proof (../verify-local-accounts-ledger.test.ts), configured exactly as
 * server/main.ts configures it (`withLocalAppSecret(loadConfig())`, the desktop app's environment):
 *
 *   node local-ai-child.ts serve [--without-ai]
 *       starts the engine on LOCAL_MODULES and prints `engine-ready port=<n>` (as main.ts does); `--without-ai` drops
 *       the accounts, ledger and models modules first, and the engines that need the ledger (the proof's negative
 *       control)
 *   node local-ai-child.ts bill <projectId> [--without-ai]
 *       one model call for the project through the billing router (a stand-in vendor answers; nothing leaves the
 *       machine), then prints one JSON line: whether the key the vendor was handed is the one the test saved
 *       (compared by SHA-256 against EXPECT_KEY_SHA256, never printed) and the call's cost
 *
 * A call is made here rather than over HTTP because no local route calls a model yet (sessions and chat join local
 * mode later in L.4–L.5); the row it writes is read back through the real server/main.ts by the proof.
 */
import { createHash } from 'node:crypto';
import { buildApp } from '../../../core/app.ts';
import { databaseTarget, loadConfig } from '../../../core/config.ts';
import { createDb } from '../../../core/db/port.ts';
import type { ModelEvent, ModelProvider } from '../../../core/llm/types.ts';
import type { ServerModule } from '../../../core/module.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { billedStream, type BilledEvent, type BillingDeps } from '../../accounts/billing.ts';
import { sealingKey } from '../../accounts/context.ts';
import type { Actor } from '../../accounts/service.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../../auth/local.ts';
import { LOCAL_MODULES, localModulesWithout } from '../../index.ts';

/** The AI modules, and the outside engines whose migration adds to the ledger's table (L.9). */
const AI_MODULES = new Set(['accounts', 'ledger', 'models', 'engines']);

const args = process.argv.slice(2);
const without = args.includes('--without-ai');
const [phase, projectId] = args.filter((arg) => !arg.startsWith('--'));
const modules: readonly ServerModule[] = without ? localModulesWithout(AI_MODULES).modules : LOCAL_MODULES;

const config = await withLocalAppSecret(loadConfig());

if (phase === 'serve') {
  const server = await startServer(config, modules);
  exitOnSignals(server);
  process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
} else if (phase === 'bill' && projectId !== undefined) {
  const database = createDb(databaseTarget(config));
  const built = buildApp({ config, database, modules });
  await built.app.ready();
  const handed: string[] = [];
  const providerFor: NonNullable<BillingDeps['providerFor']> = (options) => {
    handed.push(options.secret?.reveal() ?? '');
    const provider: ModelProvider = {
      id: 'stand-in',
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream(): AsyncGenerator<ModelEvent> {
        yield { type: 'text', text: 'done' };
        yield { type: 'usage', inputTokens: 12_000, outputTokens: 3_000 };
        yield { type: 'done', reason: 'stop' };
      },
    };
    return provider;
  };
  const actor: Actor = { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, manager: true, roleId: 'owner' };
  let costUsd: number | null = null;
  let error: string | null = null;
  try {
    await database.withTenant({ userId: actor.userId, orgId: actor.orgId }, async (db) => {
      const events = billedStream(
        { env: { db, key: sealingKey(built.services), now: built.services.now }, actor, providerFor },
        {
          role: 'coder',
          projectId,
          messages: [{ role: 'user', content: [{ type: 'text', text: 'write the test' }] }],
          maxOutputTokens: 4_000,
          needs: ['tools'],
          signal: new AbortController().signal,
        },
      );
      for await (const event of events as AsyncIterable<BilledEvent>)
        if (event.type === 'billed') costUsd = event.costUsd;
    });
  } catch (caught) {
    error = caught instanceof Error ? caught.name : 'error';
  }
  const expected = process.env['EXPECT_KEY_SHA256'] ?? '';
  const sha = (value: string) => createHash('sha256').update(value).digest('hex');
  process.stdout.write(
    `${JSON.stringify({ opened: handed.length === 1 && sha(handed[0] ?? '') === expected, costUsd, error })}\n`,
  );
  await built.app.close();
  await database.close();
} else {
  throw new Error('usage: local-ai-child.ts serve|bill <projectId> [--without-ai]');
}
