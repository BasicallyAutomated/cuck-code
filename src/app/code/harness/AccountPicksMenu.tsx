/**
 * The chat's API accounts per platform (2026-12-09).
 * Beside the Harness menu, where the Claude account menu (./ClaudeAccountMenu.tsx) sits on Claude Code, while the chat
 * runs here on this app's agent or OpenCode and the server offers a platform to pick for
 * (`getCodeSessionAccountPicks`; server/features/sessions/account-picks.ts decides which).
 *
 * One group per platform, headed by its name (the menu's headed groups: the library's menu has no nested submenus):
 *
 *  - this app's agent: "Project's pool decides" (the default, as before), then that platform's keys; the chosen one
 *    pays for the platform's models in this chat;
 *  - OpenCode: that platform's accounts, ticked; ticking one moves the platform's tick to it, ticking it again clears
 *    it. With none ticked the chat runs on all of them; with ticks, on those alone, and the model list (the runs-on
 *    answer's, read again after a change) shows their models.
 *
 * A pick is `updateCodeSession { accountPick }`, kept on the session for every device; a reply running keeps its
 * accounts, the next one uses the pick.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Menu, useToast, type MenuItemSpec } from '@cuckcode/ui';
import type {
  AccountPickHarness,
  CodeSessionAccountPick,
  CodeSessionClaudeAccount,
  CodeSessionPlatformAccounts,
  CodeSessionRunsOn,
  GetCodeSessionAccountPicksResult,
} from '../../../api/contract/index.ts';
import { useServices } from '../../services.ts';
import { toApiErrorBody } from '../../shell/index.ts';
import { LOCALE, useCopy } from '../../../copy/index.ts';
import { chatHarnessOf, pendingHarnessOf } from './harnesses.ts';

const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' });

/** The harness the chat runs on here, when it is one whose accounts this menu picks (null: another, or elsewhere). */
function pickingHarness(data: CodeSessionRunsOn | undefined): AccountPickHarness | null {
  if (data?.peer !== null || data.machine !== null) return null;
  const harness = pendingHarnessOf(data) ?? chatHarnessOf(data);
  return harness === 'cuck-code' || harness === 'opencode' || harness === 'codex' ? harness : null;
}

const picksKey = (sessionId: string) => ['code', 'session-account-picks', sessionId] as const;

/** What the trigger names: the one pick, how many, or the default. */
function pickedName(data: GetCodeSessionAccountPicksResult, none: string, many: (count: number) => string): string {
  const picked = data.platforms.flatMap((platform) =>
    platform.accounts.filter((account) => account.id === platform.picked),
  );
  if (picked.length === 0) return none;
  return picked.length === 1 ? (picked[0]?.label ?? none) : many(picked.length);
}

/** `compact`: an icon trigger (the desk's agent pane header), worded elsewhere (the phone's harness row, a chat page). */
export function AccountPicksMenu({
  sessionId,
  compact = false,
}: {
  readonly sessionId: string;
  readonly compact?: boolean;
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  const runsOn = useQuery({
    queryKey: ['code', 'session-runs-on', sessionId, false],
    queryFn: ({ signal }) => api.getCodeSessionRunsOn(sessionId, { signal }),
    retry: false,
  });
  const harness = pickingHarness(runsOn.data);
  const query = useQuery({
    queryKey: [...picksKey(sessionId), harness],
    queryFn: ({ signal }) => api.getCodeSessionAccountPicks(sessionId, { signal }),
    enabled: harness !== null,
    retry: false,
  });
  const choose = useMutation({
    mutationFn: (accountPick: CodeSessionAccountPick) => api.updateCodeSession(sessionId, { accountPick }),
    onSuccess: async () => {
      // The model list is the runs-on answer's: OpenCode's follows the picked accounts.
      await Promise.all([
        client.invalidateQueries({ queryKey: picksKey(sessionId) }),
        client.invalidateQueries({ queryKey: ['code', 'session-runs-on', sessionId] }),
      ]);
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.accountPicks.saveFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  const data = query.data;
  if (harness === null || data?.harness !== harness || data.platforms.length === 0) return null;
  const onOpenCode = harness === 'opencode';

  const stateOf = (account: CodeSessionClaudeAccount): string =>
    account.state === 'active'
      ? t('code.agent.accountPicks.active')
      : account.state === 'revoked'
        ? t('code.agent.accountPicks.revoked')
        : account.until === null
          ? t('code.agent.accountPicks.out')
          : t('code.agent.accountPicks.outUntil', { time: timeFormat.format(new Date(account.until)) });
  const pick = (platform: CodeSessionPlatformAccounts, accountId: string | null): void => {
    if (accountId === platform.picked) return;
    choose.mutate({ harness, vendor: platform.vendor, accountId });
  };
  const accountItem = (platform: CodeSessionPlatformAccounts, account: CodeSessionClaudeAccount): MenuItemSpec => {
    const label = t('code.agent.accountPicks.item', { name: account.label, state: stateOf(account) });
    const on = platform.picked === account.id;
    return onOpenCode
      ? // Ticked accounts are the ones this chat uses: ticking the ticked one clears its platform.
        {
          id: `${platform.vendor}:${account.id}`,
          label,
          checked: on,
          onSelect: () => {
            pick(platform, on ? null : account.id);
          },
        }
      : {
          id: `${platform.vendor}:${account.id}`,
          label,
          ...(on ? { icon: 'check' as const } : {}),
          onSelect: () => {
            pick(platform, account.id);
          },
        };
  };
  const items: MenuItemSpec[] = data.platforms.flatMap((platform): MenuItemSpec[] => [
    {
      id: `${platform.vendor}:heading`,
      separator: true,
      heading: t(`code.agent.accountPicks.platforms.${platform.vendor}`),
    },
    ...(onOpenCode
      ? []
      : [
          {
            id: `${platform.vendor}:default`,
            label: t('code.agent.accountPicks.platformDefault'),
            ...(platform.picked === null ? { icon: 'check' as const } : {}),
            onSelect: () => {
              pick(platform, null);
            },
          },
        ]),
    ...platform.accounts.map((account) => accountItem(platform, account)),
  ]);
  const name = pickedName(
    data,
    onOpenCode ? t('code.agent.accountPicks.allAccounts') : t('code.agent.accountPicks.poolDefault'),
    (count) => t('code.agent.accountPicks.many', { count }),
  );
  const label = onOpenCode
    ? t('code.agent.accountPicks.openCodeLabel', { name })
    : t('code.agent.accountPicks.label', { name });
  return compact ? (
    <Menu label={label} icon="apiKey" items={items} align="end" />
  ) : (
    <Menu label={label} items={items} align="end" />
  );
}
