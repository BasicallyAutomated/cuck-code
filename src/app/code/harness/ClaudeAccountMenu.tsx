/**
 * The chat's Claude account menu (2026-11-29). Beside the
 * Harness menu, only while the chat's harness is Claude Code here. Its first entry follows the project's account (the
 * default, as before); the others are the person's own Claude accounts this project may use, subscriptions first, each
 * with its state (server/features/accounts/claude-chat.ts decides which: their subscriptions, then their own Anthropic
 * API keys, 2026-12-09). The pick is kept on the session (`updateCodeSession { claudeAccountId }`), the same on
 * every device: a reply running keeps its account, and the next one runs as the pick with its conversation carried.
 *
 * `SwitchAccountAction` is the same choice offered at the end of a reply that ran its account out of usage.
 *
 * A chat with no project (`projectless`: the Code tab's chats, the Chat tab's assistant chats) has no project account:
 * its first entry is the person's default Claude account (what the server reads for it), and says so.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Menu, useToast, type MenuItemSpec } from '@cuckcode/ui';
import type { CodeSessionClaudeAccount, CodeSessionRunsOn } from '../../../api/contract/index.ts';
import { useServices } from '../../services.ts';
import { toApiErrorBody } from '../../shell/index.ts';
import { LOCALE, useCopy } from '../../../copy/index.ts';
import { chatHarnessOf, pendingHarnessOf } from './harnesses.ts';

const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' });
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'medium', timeStyle: 'short' });

/** When an out account comes back: the time today, the date and time later. */
function whenBack(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return at.toDateString() === now.toDateString() ? timeFormat.format(at) : dateTimeFormat.format(at);
}

/** The query key the menu and the reply's action share. */
const claudeAccountsKey = (sessionId: string) => ['code', 'session-claude-accounts', sessionId] as const;

/** Whether the chat's harness is Claude Code here (the Harness menu's own reading of the runs-on answer). */
function onClaudeHere(data: CodeSessionRunsOn | undefined): boolean {
  if (data?.peer !== null || data.machine !== null) return false;
  return (pendingHarnessOf(data) ?? chatHarnessOf(data)) === 'claude-code';
}

/** The chat's account list and the change that sets its pick (both read again after a change). */
function useClaudeAccounts(sessionId: string, enabled: boolean) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  const query = useQuery({
    queryKey: claudeAccountsKey(sessionId),
    queryFn: ({ signal }) => api.getCodeSessionClaudeAccounts(sessionId, { signal }),
    enabled,
    retry: false,
  });
  const choose = useMutation({
    mutationFn: (accountId: string | null) => api.updateCodeSession(sessionId, { claudeAccountId: accountId }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: claudeAccountsKey(sessionId) }),
        client.invalidateQueries({ queryKey: ['code', 'session-runs-on', sessionId] }),
      ]);
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.claudeAccount.saveFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  return { query, choose };
}

/** The runs-on answer, from the key the Harness menu reads (one request serves both). */
function useRunsOn(sessionId: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: ['code', 'session-runs-on', sessionId, false],
    queryFn: ({ signal }) => api.getCodeSessionRunsOn(sessionId, { signal }),
    retry: false,
  });
}

/**
 * `compact`: an icon trigger, its account named in its label (the desk's agent pane header, where a worded trigger
 * pushed the pane's own controls out of it at 480 px); worded elsewhere (the phone's harness row, a chat's page header).
 */
export function ClaudeAccountMenu({
  sessionId,
  running,
  compact = false,
  projectless = false,
}: {
  readonly sessionId: string;
  readonly running: boolean;
  readonly compact?: boolean;
  /** The chat has no project: its first entry is the person's default account. */
  readonly projectless?: boolean;
}) {
  const t = useCopy();
  const runsOn = useRunsOn(sessionId);
  const shown = onClaudeHere(runsOn.data);
  const { query, choose } = useClaudeAccounts(sessionId, shown);
  // Picked while a reply runs: it takes over from the next one, and the label says so until this one ends.
  const [later, setLater] = useState(false);
  const [wasRunning, setWasRunning] = useState(running);
  if (wasRunning !== running) {
    setWasRunning(running);
    if (!running) setLater(false);
  }
  const data = query.data;
  if (!shown || data === undefined) return null;
  const stateOf = (account: CodeSessionClaudeAccount): string =>
    account.state === 'active'
      ? t('code.agent.claudeAccount.active')
      : account.state === 'revoked'
        ? t('code.agent.claudeAccount.revoked')
        : account.until === null
          ? t('code.agent.claudeAccount.out')
          : t('code.agent.claudeAccount.outUntil', { time: whenBack(account.until) });
  const nameOf = (account: CodeSessionClaudeAccount): string =>
    account.kind === 'api-key' ? t('code.agent.claudeAccount.apiKey', { name: account.label }) : account.label;
  const picked = choose.isPending ? choose.variables : data.picked;
  const pickedAccount = data.accounts.find((account) => account.id === picked) ?? null;
  const none = projectless ? t('code.agent.claudeAccount.defaultNone') : t('code.agent.claudeAccount.projectNone');
  const name =
    pickedAccount !== null
      ? pickedAccount.label
      : data.project === null
        ? none
        : projectless
          ? t('code.agent.claudeAccount.followsDefault', { name: data.project.label })
          : t('code.agent.claudeAccount.followsProject', { name: data.project.label });
  const label = t('code.agent.claudeAccount.label', {
    name: later ? t('code.agent.harness.next', { name }) : name,
  });
  const pick = (accountId: string | null): void => {
    if (accountId === data.picked) return;
    if (running) setLater(true);
    choose.mutate(accountId);
  };
  const items: MenuItemSpec[] = [
    {
      id: 'project',
      label:
        data.project === null
          ? none
          : t('code.agent.claudeAccount.item', {
              name: projectless
                ? t('code.agent.claudeAccount.defaultItem', { name: data.project.label })
                : t('code.agent.claudeAccount.projectItem', { name: data.project.label }),
              state: stateOf(data.project),
            }),
      ...(pickedAccount === null ? { icon: 'check' as const } : {}),
      onSelect: () => {
        pick(null);
      },
    },
    { id: 'project-separator', separator: true },
    ...data.accounts.map((account): MenuItemSpec => ({
      id: account.id,
      label: t('code.agent.claudeAccount.item', { name: nameOf(account), state: stateOf(account) }),
      ...(pickedAccount?.id === account.id ? { icon: 'check' as const } : {}),
      onSelect: () => {
        pick(account.id);
      },
    })),
  ];
  return compact ? (
    <Menu label={label} icon="user" items={items} align="end" />
  ) : (
    <Menu label={label} items={items} align="end" />
  );
}

/**
 * At the end of a reply that ran its Claude account out (the reply's `model_unavailable`), while the chat runs on
 * Claude Code as an account that is still out: "Switch this chat to <another active account>", the first active one.
 * Nothing shows when there is none, or once the chat runs as an account that can answer.
 */
export function SwitchAccountAction({ sessionId }: { readonly sessionId: string }) {
  const t = useCopy();
  const toast = useToast();
  const runsOn = useRunsOn(sessionId);
  const shown = onClaudeHere(runsOn.data);
  const { query, choose } = useClaudeAccounts(sessionId, shown);
  const data = query.data;
  if (!shown || data === undefined) return null;
  // Only while the chat still runs as an account that is out (moved already, or back from its limit: nothing to offer).
  const current = data.accounts.find((account) => account.id === data.picked) ?? data.project;
  if (current?.state !== 'out') return null;
  const next = data.accounts.find((account) => account.state === 'active' && account.id !== current.id);
  if (next === undefined) return null;
  return (
    <Button
      size="sm"
      variant="secondary"
      icon="transfer"
      disabled={choose.isPending}
      onClick={() => {
        choose.mutate(next.id, {
          onSuccess: () => {
            toast.show({ title: t('code.agent.claudeAccount.switched', { name: next.label }), tone: 'success' });
          },
        });
      }}
    >
      {t('code.agent.claudeAccount.switchTo', { name: next.label })}
    </Button>
  );
}
