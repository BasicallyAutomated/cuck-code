/**
 * The model keys local mode finds in the environment, by vendor: what the engine turns into its environment accounts
 * (server/features/accounts/env-accounts.ts), with `<PREFIX>_ANTHROPIC_API_KEY` standing in for `ANTHROPIC_API_KEY`
 * (./open.ts `engineEnvOf`). Any one is enough for a turn. Only the names are read into the answer, never a value.
 */
import { envName } from '../brand.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** The vendors and the variables that carry their key, in the order `doctor` names them. */
export const VENDOR_KEY_VARIABLES: readonly { readonly vendor: string; readonly names: readonly string[] }[] = [
  { vendor: 'Anthropic', names: [envName('ANTHROPIC_API_KEY'), 'ANTHROPIC_API_KEY'] },
  { vendor: 'Fireworks', names: ['FIREWORKS_API_KEY'] },
  { vendor: 'OpenAI-compatible', names: ['OPENAI_API_KEY'] },
];

/**
 * Whether a failed turn failed for want of any model key: a local session (not the mock) with no vendor key in `env`.
 * The router then says only "No account can pay for this work."; the terminal and the headless run say what to set
 * (`errors.noModelKey`, CLI hunt 14).
 */
export function failedForNoKey(status: string, mock: boolean, env: Env): boolean {
  return status === 'error' && !mock && vendorKeysOf(env).length === 0;
}

/** The vendors whose key is set (non-blank) in `env`. */
export function vendorKeysOf(env: Env): readonly string[] {
  return VENDOR_KEY_VARIABLES.filter(({ names }) => names.some((name) => (env[name]?.trim() ?? '') !== '')).map(
    ({ vendor }) => vendor,
  );
}
