/**
 * The mock's per-chat API account per platform (`getCodeSessionAccountPicks`, `updateCodeSession { accountPick }`):
 * what server/features/sessions/account-picks.ts answers, over the sample accounts (src/mocks/code.mock.ts). On
 * OpenCode a chat with picks runs on those accounts alone, and its model list is their platforms' models.
 */
import type {
  AccountPickHarness,
  ChatHarnessId,
  CodeSessionAccountPick,
  CodeSessionEngine,
  GetCodeSessionAccountPicksResult,
} from '../../contract/index.ts';
import { codeErrors, SAMPLE_PICKABLE_ACCOUNTS } from '../../../mocks/code.mock.ts';
import { SAMPLE_OPENCODE_ACCOUNT, SAMPLE_OPENCODE_MODELS } from '../../../mocks/chat-harnesses.mock.ts';
import { ApiFailure } from '../../errors.ts';

/** A chat's picks: harness → platform → account id. */
export type MockAccountPicks = Partial<Record<AccountPickHarness, Readonly<Record<string, string>>>>;

const pickHarnessOf = (harness: ChatHarnessId): AccountPickHarness | null =>
  harness === 'cuck-code' || harness === 'opencode' || harness === 'codex' ? harness : null;

export function accountPicksOf(
  sessionId: string,
  harness: ChatHarnessId,
  picks: MockAccountPicks,
): GetCodeSessionAccountPicksResult {
  const on = pickHarnessOf(harness);
  if (on === null) return { sessionId, harness: null, platforms: [] };
  const picked = picks[on] ?? {};
  return {
    sessionId,
    harness: on,
    platforms: SAMPLE_PICKABLE_ACCOUNTS[on].map((platform) => ({
      ...platform,
      picked: picked[platform.vendor] ?? null,
    })),
  };
}

/** The picks with `pick` applied; refused as the server refuses an account that is not that platform's. */
export function withAccountPick(picks: MockAccountPicks, pick: CodeSessionAccountPick): MockAccountPicks {
  const platform = SAMPLE_PICKABLE_ACCOUNTS[pick.harness].find((entry) => entry.vendor === pick.vendor);
  if (pick.accountId !== null && platform?.accounts.some((account) => account.id === pick.accountId) !== true)
    throw new ApiFailure(codeErrors.accountPickRefused.error);
  const { [pick.vendor]: _dropped, ...rest } = picks[pick.harness] ?? {};
  return { ...picks, [pick.harness]: pick.accountId === null ? rest : { ...rest, [pick.vendor]: pick.accountId } };
}

/** OpenCode's engine for a chat: with picks, its picked accounts' platforms' models only, each noted by its account. */
export function openCodeEngineOf(picks: MockAccountPicks): CodeSessionEngine {
  const picked = Object.entries(picks.opencode ?? {});
  if (picked.length === 0)
    return { kind: 'harness', harness: 'opencode', account: SAMPLE_OPENCODE_ACCOUNT, models: SAMPLE_OPENCODE_MODELS };
  const accountOf = (vendor: string) =>
    SAMPLE_PICKABLE_ACCOUNTS.opencode
      .find((platform) => platform.vendor === vendor)
      ?.accounts.find((account) => account.id === picks.opencode?.[vendor]);
  const models = SAMPLE_OPENCODE_MODELS.flatMap((model) => {
    const account = accountOf(model.id.slice(0, model.id.indexOf('/')));
    return account === undefined ? [] : [{ ...model, note: account.label }];
  });
  const first = picked.map(([vendor]) => accountOf(vendor)).find((account) => account !== undefined);
  return {
    kind: 'harness',
    harness: 'opencode',
    account: first === undefined ? SAMPLE_OPENCODE_ACCOUNT : { id: first.id, label: first.label },
    models,
  };
}
