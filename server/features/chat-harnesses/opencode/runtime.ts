/**
 * OpenCode as a chat harness (src/api/contract/chat-harnesses.ts; 2026-11-29): `opencode serve` (../../engines/opencode.ts) answering a chat's turns on ONE of the person's
 * API-key or local-model accounts, never a subscription (docs/w0/A0.7).
 *
 *  - Which accounts: the person's usable key accounts of a vendor OpenCode takes (`OPENCODE_KEY_VENDORS`), the
 *    environment's keys included; a revoked one is left out, a held one listed as unavailable.
 *  - Which models: every listed catalogue model one of those accounts serves (./models.ts), by its catalogue id.
 *  - Which account a turn runs as (`accountFor`): the one that serves the chat's model; with no model picked, the
 *    project's "Billed to" account when it is one of these, else the first. None: refused, saying what to add.
 *  - A chat's own picks (2026-12-09; ../../sessions/account-picks.ts): one account per platform; with any, the
 *    chat runs on ONLY those (`pickedRows`), so its model list is theirs and each run's provider gets that key alone.
 *  - The turn: ./turn.ts.
 */
import { accountServes, isListed, knownCatalogue } from '@cuckcode/model-routing';
import type { ChatHarnessAccount, ChatHarnessAvailability } from '../../../../src/api/contract/index.ts';
import { statusOf, toAccountRef, type AccountRow } from '../../accounts/repo.ts';
import { billedTo, usableAccounts } from '../../accounts/service.ts';
import { OPENCODE_KEY_VENDORS } from '../../engines/accounts.ts';
import { KEYLESS_VENDORS, type EngineKeyVendor } from '../../engines/sign-in.ts';
import type {
  ChatHarnessRuntime,
  HarnessAccountPicks,
  HarnessAsker,
  HarnessRefusal,
  HarnessTurnAccount,
} from '../registry.ts';
import { openCodeInstall } from './install.ts';
import { openCodeMenu, type OpenCodeCatalogueModel } from './models.ts';
import { startOnOpenCode } from './turn.ts';

/** The words a refusal says (data: the menus show them as the server wrote them). */
export const OPENCODE_NEEDS_ACCOUNT =
  'OpenCode needs an API-key or local-model account (never a subscription): add one in Settings › My AI accounts.';
const NOT_INSTALLED = 'OpenCode isn’t installed on this machine (the `opencode` command was not found).';

const isOpenCodeVendor = (vendor: string): vendor is EngineKeyVendor =>
  (OPENCODE_KEY_VENDORS as readonly string[]).includes(vendor);

/** The person's accounts OpenCode can run as, revoked ones left out. */
export async function openCodeAccounts(asker: HarnessAsker): Promise<readonly AccountRow[]> {
  const now = asker.env.now();
  return (await usableAccounts(asker.env, asker.actor)).filter(
    (row) => row.kind === 'api-key' && isOpenCodeVendor(row.vendor) && statusOf(row, now).kind !== 'revoked',
  );
}

const ready = (row: AccountRow, now: Date): boolean => statusOf(row, now).kind === 'active';

/** The accounts a chat with `picks` runs on: the picked ones (one per platform); no pick, every one. */
export function pickedRows(rows: readonly AccountRow[], picks: HarnessAccountPicks = {}): readonly AccountRow[] {
  if (Object.keys(picks).length === 0) return rows;
  return rows.filter((row) => picks[row.vendor] === row.id);
}

/** The listed catalogue models, in catalogue order. */
export function catalogueModels(): readonly OpenCodeCatalogueModel[] {
  return knownCatalogue()
    .filter((entry) => isListed(entry) && !entry.capabilities.includes('embeddings'))
    .map((entry) => ({ id: entry.id, vendorModel: entry.vendorModel, displayName: entry.displayName }));
}

/** The first ready account of `rows` that serves `modelId`. */
export function accountServing(rows: readonly AccountRow[], modelId: string, now: Date): AccountRow | null {
  return rows.find((row) => ready(row, now) && accountServes(toAccountRef(row, now), modelId)) ?? null;
}

function accountView(row: AccountRow, now: Date): ChatHarnessAccount {
  const status = statusOf(row, now);
  return {
    id: row.id,
    label: row.label,
    vendor: row.vendor,
    signIn: 'api-key',
    state: status.kind === 'active' ? 'ready' : 'unavailable',
    detail:
      status.kind === 'active'
        ? KEYLESS_VENDORS.has(row.vendor as EngineKeyVendor) && row.base_url !== null
          ? row.base_url
          : null
        : status.kind === 'limited'
          ? `held until ${status.until} (${status.reason})`
          : status.kind === 'over-budget'
            ? 'over its budget'
            : status.kind,
  };
}

const turnAccountOf = (row: AccountRow): HarnessTurnAccount => ({
  accountId: row.id,
  label: row.label,
  // The person's own model server costs nothing here; a vendor's key is billed.
  billed: !KEYLESS_VENDORS.has(row.vendor as EngineKeyVendor),
});

export const OPENCODE_RUNTIME: ChatHarnessRuntime = {
  id: 'opencode',
  name: 'OpenCode',
  description: 'OpenCode on your API keys or local models (never a subscription).',
  signIn: [{ kind: 'api-key', vendors: OPENCODE_KEY_VENDORS }],
  carries: ['conversation', 'memory', 'files', 'resume'],

  async describe(asker, _signal, picks) {
    const now = asker.env.now();
    const install = await openCodeInstall(asker.services);
    const rows = pickedRows(await openCodeAccounts(asker), picks);
    const models = openCodeMenu(catalogueModels(), (modelId) => accountServing(rows, modelId, now));
    const availability: ChatHarnessAvailability = !install.installed
      ? { state: 'unavailable', reason: 'not-installed', detail: NOT_INSTALLED }
      : !rows.some((row) => ready(row, now))
        ? { state: 'unavailable', reason: 'no-account', detail: OPENCODE_NEEDS_ACCOUNT }
        : { state: 'available' };
    return {
      install: { installed: install.installed, version: install.version },
      accounts: rows.map((row) => accountView(row, now)),
      models,
      availability,
    };
  },

  async accountFor(asker, _owner, projectId, modelId, picks): Promise<HarnessTurnAccount | HarnessRefusal> {
    const now = asker.env.now();
    const rows = pickedRows(await openCodeAccounts(asker), picks);
    if (modelId !== null) {
      const serving = accountServing(rows, modelId, now);
      if (serving !== null) return turnAccountOf(serving);
      if (rows.some((row) => ready(row, now)))
        return {
          refused: `None of your OpenCode accounts serves ${modelId}: pick another model, or add an account that serves it in Settings › My AI accounts.`,
        };
      return { refused: OPENCODE_NEEDS_ACCOUNT };
    }
    // No model picked: the project's own "Billed to" account when OpenCode can run on it, else the first ready one.
    const billing = await billedTo(asker.env, asker.actor, { projectId }, { apiCallsOnly: true }).catch(() => null);
    const billed = rows.find((row) => row.id === billing?.account?.id && ready(row, now));
    const first = billed ?? rows.find((row) => ready(row, now));
    return first === undefined ? { refused: OPENCODE_NEEDS_ACCOUNT } : turnAccountOf(first);
  },

  pickableAccounts: openCodeAccounts,

  // OpenCode takes no mid-turn messages: what is sent while it works is carried to the next turn.
  startTurn: async (turn) => {
    await startOnOpenCode(turn);
    return {};
  },
};
