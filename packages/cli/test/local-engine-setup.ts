/**
 * What the person sets once in Settings before `--server local` can run a turn on a fresh app folder (L.10): the app
 * default pays with the environment's account of `vendor`, and, for a vendor the default chains do not name, the
 * coder's chain is a priced model of it. Done on the folder's engine (booted in the test's process and stopped again),
 * so the run under test boots or attaches to it.
 *
 * A changed chain makes the engine evaluate it (L.7: `evaluations.run`, a suite of model calls through the same
 * vendor), so Anthropic, which the default chains already name, sets the pool only.
 */
import { ENV_ACCOUNT_IDS, type EnvVendor } from '../../../server/features/accounts/env-accounts.ts';
import { LOCAL_USER_ID } from '../../../server/features/auth/local.ts';
import { closeEngine, openEngine } from '../src/engine/open.ts';

/** The coder's chain a vendor needs set (none: the default chains already name its models). */
const CODER: Readonly<Record<'anthropic' | 'openai-compatible', string | null>> = {
  anthropic: null,
  'openai-compatible': 'openai/gpt-5-mini',
};

export async function configureLocalEngine(
  env: Readonly<Record<string, string | undefined>>,
  vendor: Extract<EnvVendor, 'anthropic' | 'openai-compatible'>,
): Promise<void> {
  const engine = await openEngine({ env });
  try {
    const put = async (route: string, body: object): Promise<void> => {
      const response = await fetch(`${engine.url}${route}`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${engine.attach.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw new Error(`${route}: ${String(response.status)} ${await response.text()}`);
    };
    await put('/v1/ai-pools', {
      level: 'person',
      ownerId: LOCAL_USER_ID,
      accountIds: [ENV_ACCOUNT_IDS[vendor]],
      borrowFrom: null,
    });
    const coder = CODER[vendor];
    if (coder !== null) {
      await put('/v1/models/chains', {
        role: 'coder',
        featureKey: null,
        entries: [{ modelId: coder, requires: ['tools'] }],
      });
    }
  } finally {
    await closeEngine(engine);
  }
}
