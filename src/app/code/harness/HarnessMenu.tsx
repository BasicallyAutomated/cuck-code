/**
 * The chat's Harness menu (2026-11-28; 2026-11-29: Codex
 * and OpenCode too, and no rows of per-harness buttons): which agent answers the session's turns here, always in view
 * with its name. Its items are the server's ONE harness list (./harnesses.ts: Cuck Code, Claude Code, OpenCode,
 * Codex), so a harness added later shows up here without touching this file; one that cannot answer here is listed and
 * cannot be picked, and "Convert harness…" opens the dialog that says why and what comes along
 * (./ConvertHarnessDialog.tsx). Choosing one calls the same runs-on endpoint the Session tab does, and the composer's
 * options menu follows at once (it reads the same answer).
 *
 * A session running on a paired computer or with its tools on an SSH machine says so here and is moved from the
 * Session tab (choosing a harness here would move it back to this computer).
 *
 * While a reply runs, a pick is kept by the server and takes over when that reply ends (2026-11-29): the label names it, "…, after this reply".
 *
 * Shared (src/app/code/harness): the Code tab's chats and the Chat tab's assistant chats (2026-11-30). A Chat tab chat that has no
 * agent session yet (`sessionId` null) gets the same list for its `unstarted` harness; a pick there is the chat's own
 * (./harnesses.ts › `UnstartedHarness`). `compact`: an icon trigger named by the same label (a phone's header).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useState } from 'react';
import { Menu, useToast, type MenuItemSpec } from '@cuckcode/ui';
import type { ChatHarness, ChatHarnessId, CodeSessionRunsOn } from '../../../api/contract/index.ts';
import { CHAT_HARNESS_IDS } from '../../../api/contract/index.ts';
import { useServices } from '../../services.ts';
import { toApiErrorBody } from '../../shell/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import {
  CHAT_HARNESSES_KEY,
  chatHarnessesQuery,
  chatHarnessOf,
  convertTargets,
  pendingHarnessOf,
  runsOnRequestFor,
  type UnstartedHarness,
} from './harnesses.ts';

/** Convert harness: its own chunk, loaded when the dialog first opens (it is mounted only while open). */
const ConvertHarnessDialog = lazy(() =>
  import('./ConvertHarnessDialog.tsx').then((module) => ({ default: module.ConvertHarnessDialog })),
);

/** How often the answer is read again while a change waits for a reply that already ended. */
export const PENDING_POLL_MS = 1_000;

/** A harness's name before the list has loaded (the built-in two by their copy, the rest as the server names them). */
function nameOf(t: ReturnType<typeof useCopy>, list: readonly ChatHarness[], id: ChatHarnessId): string {
  const listed = list.find((harness) => harness.id === id)?.name;
  if (listed !== undefined) return listed;
  return id === 'cuck-code'
    ? t('code.agent.harness.cuckCode')
    : id === 'claude-code'
      ? t('code.agent.harness.claudeCode')
      : t(`code.agent.harness.names.${id}`);
}

/** The menu's label: the harness now (or the one waiting), or that the chat runs elsewhere. */
function harnessLabel(
  t: ReturnType<typeof useCopy>,
  data: CodeSessionRunsOn | null,
  now: ChatHarnessId,
  list: readonly ChatHarness[],
  choosing: ChatHarnessId | null,
): CopyText {
  if (data !== null && (data.peer !== null || data.machine !== null)) return t('code.agent.harness.elsewhere');
  const waiting = data === null ? null : pendingHarnessOf(data);
  const shown = choosing ?? waiting ?? now;
  const name =
    choosing === null && waiting === null && data?.engine.kind === 'refused'
      ? t('code.agent.harness.refusedName', { name: nameOf(t, list, now) })
      : nameOf(t, list, shown);
  const later = waiting !== null && waiting !== now;
  return t('code.agent.harness.label', { name: later ? t('code.agent.harness.next', { name }) : name });
}

export function HarnessMenu({
  sessionId,
  running,
  compact = false,
  unstarted,
}: {
  /** The chat's agent session; null: it has none yet (`unstarted` then says what a pick does). */
  readonly sessionId: string | null;
  readonly running: boolean;
  readonly compact?: boolean;
  readonly unstarted?: UnstartedHarness;
}) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  const [converting, setConverting] = useState(false);
  // The key the Session tab's control and the composer's switch rows read, so one answer serves all three.
  const query = useQuery({
    queryKey: ['code', 'session-runs-on', sessionId, false],
    queryFn: ({ signal }) => api.getCodeSessionRunsOn(sessionId ?? '', { signal }),
    enabled: sessionId !== null,
    retry: false,
    // A pick made while a reply ran is applied just after it ends: read again until it has.
    refetchInterval: (current) => (!running && current.state.data?.pending !== undefined ? PENDING_POLL_MS : false),
  });
  const harnesses = useQuery(chatHarnessesQuery(api));
  const choose = useMutation({
    mutationFn: async (harness: ChatHarnessId) => {
      // No session yet: the pick is the chat's own (it starts one on the harness, or holds the pick).
      if (sessionId === null) await unstarted?.onPick(harness);
      else await api.setCodeSessionRunsOn(sessionId, runsOnRequestFor(harness));
    },
    onSuccess: async () => {
      if (sessionId !== null) await client.invalidateQueries({ queryKey: ['code', 'session-runs-on', sessionId] });
      await client.invalidateQueries({ queryKey: CHAT_HARNESSES_KEY });
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.options.claudeCodeSwitchFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  // A chat with no session yet runs nowhere else: its harness is the one it will start on.
  const data = sessionId === null ? null : query.data;
  if (data === undefined || (data === null && unstarted === undefined)) return null;
  const list = harnesses.data?.harnesses ?? [];
  const here = data === null || (data.peer === null && data.machine === null);
  const now = data === null ? (unstarted?.harness ?? 'cuck-code') : chatHarnessOf(data);
  const picked = choose.isPending ? choose.variables : ((data === null ? null : pendingHarnessOf(data)) ?? now);
  const targets = convertTargets(list, now, here);
  const items: MenuItemSpec[] = [
    ...CHAT_HARNESS_IDS.map((id): MenuItemSpec => {
      const target = targets.find((entry) => entry.harness.id === id);
      const name = nameOf(t, list, id);
      const engine = data?.engine;
      const account =
        id === 'claude-code' && engine?.kind === 'claude-code'
          ? engine.account.label
          : engine?.kind === 'harness' && engine.harness === id
            ? engine.account.label
            : null;
      return {
        id: `harness-${id}`,
        label:
          target?.state === 'refused'
            ? t('code.agent.harness.itemUnavailable', { name })
            : id === 'cuck-code'
              ? t('code.agent.harness.cuckCodeItem')
              : id === 'claude-code'
                ? account === null
                  ? t('code.agent.harness.claudeCodeItem')
                  : t('code.agent.harness.claudeCodeItemAs', { account })
                : account !== null
                  ? t('code.agent.harness.itemAs', { name, account })
                  : t('code.agent.harness.itemOf', { name, description: target?.harness.description ?? '' }),
        ...(picked === id ? { icon: 'check' as const } : {}),
        // Until the list loads only this app's agent and Claude Code are known to be offered.
        disabled:
          !here ||
          picked === id ||
          (target === undefined ? id !== 'cuck-code' && id !== 'claude-code' : target.state === 'refused'),
        onSelect: () => {
          choose.mutate(id);
        },
      };
    }),
    { id: 'harness-separator', separator: true },
    {
      id: 'harness-convert',
      label: t('code.agent.harness.convert'),
      icon: 'regenerate',
      onSelect: () => {
        setConverting(true);
      },
    },
  ];
  return (
    <>
      <Menu
        label={harnessLabel(t, data, now, list, choose.isPending ? choose.variables : null)}
        items={items}
        align="end"
        {...(compact ? { icon: 'assistant' as const } : {})}
      />
      {converting ? (
        <Suspense fallback={null}>
          <ConvertHarnessDialog
            sessionId={sessionId}
            runsOn={data}
            running={running}
            open={converting}
            onOpenChange={setConverting}
            {...(unstarted === undefined ? {} : { unstarted })}
          />
        </Suspense>
      ) : null}
    </>
  );
}
