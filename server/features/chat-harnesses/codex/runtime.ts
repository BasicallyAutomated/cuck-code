/**
 * Codex as a chat harness (the chat harnesses' `ChatHarnessRuntime` for `codex`): OpenAI's unmodified `codex` CLI
 * (../../engines/codex.ts, its app-server) answering a chat's turns as ONE of the person's accounts:
 *
 *  - a ChatGPT plan (`chatgpt-subscription`), signed in through Codex's own `codex login --device-auth` in that account's
 *    own CODEX_HOME (./sign-in.ts): a flat price, not billed;
 *  - an OpenAI key (`api-key`, vendor `openai-compatible`): billed per call.
 *
 * Which account a turn runs as (`codexTurnAccount`): the person's first ChatGPT plan that is not held (a flat price
 * wins), else the OpenAI key the project's pool bills, else their own first OpenAI key; none: refused, saying what to
 * add. Never another person's plan, never a fallback to the API pools.
 *
 * Its models (`CODEX_MODELS`): what Codex 0.171.0 (the serve image's pin) lists itself (`model/list`, measured
 * 2026-11-29); none picked runs Codex's own default.
 */
import type { AccountRow } from '../../accounts/repo.ts';
import { statusOf } from '../../accounts/repo.ts';
import { codexAccountChoices, codexAccountFacts } from '../../accounts/codex.ts';
import { codexInstall } from '../../engines/codex-install.ts';
import { CODEX_SIGN_IN_TERMINAL } from './sign-in.ts';
import type {
  ChatHarnessAccount,
  ChatHarnessAvailability,
  ChatHarnessCarry,
  ChatHarnessModel,
  ChatHarnessSignInMethod,
} from '../../../../src/api/contract/index.ts';
import type {
  HarnessAccountPicks,
  HarnessAsker,
  HarnessDescription,
  HarnessRefusal,
  HarnessTurnAccount,
} from '../registry.ts';

export const CODEX_NAME = 'Codex';
export const CODEX_DESCRIPTION = 'OpenAI’s Codex CLI on your ChatGPT plan (signed in through Codex) or an OpenAI key.';

/** How Codex signs in: its own device-code login for a ChatGPT plan, or an OpenAI key. */
export const CODEX_SIGN_IN: readonly ChatHarnessSignInMethod[] = [
  { kind: 'terminal', accountKind: 'chatgpt-subscription', vendor: 'openai-compatible' },
  { kind: 'api-key', vendors: ['openai-compatible'] },
];

/** What a chat converted to Codex takes along (its own thread resumes on the same account; this app's tools are lent). */
export const CODEX_CARRIES: readonly ChatHarnessCarry[] = ['conversation', 'memory', 'files', 'tools', 'resume'];

/** The models Codex 0.171.0 lists (`model/list`), its default first. */
export const CODEX_MODELS: readonly ChatHarnessModel[] = [
  { id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol', note: 'Codex’s default: fast, for coding and everyday work' },
  { id: 'gpt-6.2-astra', name: 'GPT-6.2-Astra', note: 'The most capable, for complex coding and professional work' },
  { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', note: 'Efficient, strong at visual understanding and computer use' },
  { id: 'gpt-6.1-sol', name: 'GPT-6.1-Sol', note: 'The previous generation’s coding model' },
  { id: 'gpt-6-astra', name: 'GPT-6-Astra' },
  { id: 'gpt-6-sol', name: 'GPT-6-Sol' },
  { id: 'gpt-6-luna', name: 'GPT-6-Luna', note: 'Fast and affordable, for easier tasks' },
  { id: 'gpt-5.6-sol', name: 'GPT-5.6-Sol' },
  { id: 'gpt-5.6-terra', name: 'GPT-5.6-Terra' },
  { id: 'gpt-5.6-luna', name: 'GPT-5.6-Luna' },
  { id: 'gpt-5.5', name: 'GPT-5.5' },
];

export const CODEX_NEEDS_ACCOUNT =
  'Codex needs a ChatGPT plan signed in through Codex, or an OpenAI key: add one in Settings › Harnesses.';
const NOT_INSTALLED = 'Codex isn’t installed on this machine (the `codex` command was not found).';
const NOT_SIGNED_IN = 'None of your ChatGPT plans is signed in to Codex here: sign one in in Settings › Harnesses.';

const active = (row: AccountRow, now: Date): boolean => statusOf(row, now).kind === 'active';

/** The account a turn runs as, of the person's Codex accounts (`choices`, plans first), or null. */
export function codexTurnAccount(
  choices: readonly AccountRow[],
  billedId: string | null,
  now: Date,
): AccountRow | null {
  const ready = choices.filter((row) => active(row, now));
  return (
    ready.find((row) => row.kind === 'chatgpt-subscription') ??
    ready.find((row) => row.id === billedId) ??
    ready.find((row) => row.kind === 'api-key') ??
    null
  );
}

function heldDetail(row: AccountRow, now: Date): string | null {
  const status = statusOf(row, now);
  if (status.kind === 'limited') return `held until ${status.until} (${status.reason})`;
  if (status.kind === 'over-budget') return 'over its budget';
  return status.kind === 'active' ? null : status.kind;
}

export async function describeCodex(asker: HarnessAsker): Promise<HarnessDescription> {
  const now = asker.env.now();
  const install = await codexInstall(asker.services);
  const facts = await codexAccountFacts(asker.env, asker.actor, null);
  const choices = codexAccountChoices(facts, asker.actor);
  const accounts: ChatHarnessAccount[] = await Promise.all(
    choices.map(async (row): Promise<ChatHarnessAccount> => {
      const base = { id: row.id, label: row.label, vendor: row.vendor };
      const held = heldDetail(row, now);
      if (row.kind === 'api-key')
        return { ...base, signIn: 'api-key', state: held === null ? 'ready' : 'unavailable', detail: held };
      if (held !== null) return { ...base, signIn: 'terminal', state: 'unavailable', detail: held };
      if (!install.installed) return { ...base, signIn: 'terminal', state: 'unknown', detail: null };
      const signIn = await CODEX_SIGN_IN_TERMINAL.state(asker, row.id).catch(() => null);
      const state = signIn?.state === 'signed-in' || signIn?.state === 'not-signed-in' ? signIn.state : 'unknown';
      return { ...base, signIn: 'terminal', state, detail: null };
    }),
  );
  const usable = accounts.filter((account) => account.state === 'ready' || account.state === 'signed-in');
  const availability: ChatHarnessAvailability = !install.installed
    ? { state: 'unavailable', reason: 'not-installed', detail: NOT_INSTALLED }
    : accounts.length === 0
      ? { state: 'unavailable', reason: 'no-account', detail: CODEX_NEEDS_ACCOUNT }
      : usable.length === 0
        ? { state: 'unavailable', reason: 'not-signed-in', detail: NOT_SIGNED_IN }
        : { state: 'available' };
  return {
    install: { installed: install.installed, version: install.version },
    accounts,
    models: CODEX_MODELS,
    availability,
  };
}

/** The platform Codex speaks to: OpenAI, so a chat's one pick is under it. */
export const CODEX_PLATFORM = 'openai-compatible';

/** The accounts a Codex chat may pick from: its ChatGPT plans, then the OpenAI keys. */
export async function codexPickableAccounts(asker: HarnessAsker): Promise<readonly AccountRow[]> {
  return codexAccountChoices(await codexAccountFacts(asker.env, asker.actor, null), asker.actor);
}

export async function codexAccountForTurn(
  asker: HarnessAsker,
  projectId: string,
  picks: HarnessAccountPicks = {},
): Promise<HarnessTurnAccount | HarnessRefusal> {
  const facts = await codexAccountFacts(asker.env, asker.actor, projectId);
  const picked = picks[CODEX_PLATFORM];
  if (picked !== undefined) {
    // The chat's own pick runs the turn; held, it is said so and the turn is refused, never run as another account.
    const row = codexAccountChoices(facts, asker.actor).find((choice) => choice.id === picked);
    if (row !== undefined) {
      const held = heldDetail(row, facts.now);
      if (held !== null)
        return { refused: `The Codex account picked for this chat (${row.label}) is ${held}: pick another, or wait.` };
      return { accountId: row.id, label: row.label, billed: row.kind === 'api-key' };
    }
  }
  const chosen = codexTurnAccount(codexAccountChoices(facts, asker.actor), facts.billed?.id ?? null, facts.now);
  if (chosen === null) return { refused: CODEX_NEEDS_ACCOUNT };
  return { accountId: chosen.id, label: chosen.label, billed: chosen.kind === 'api-key' };
}
