/**
 * The agent composer's session rows and `/compact` (2026-11-24): the "Claude Code session" switch in the options
 * menu (the same `runs-on` endpoint as the Session tab's button), and manual compaction: "Compact conversation" in the
 * same menu and the `/compact [focus]` command. A session on Claude Code is compacted by Claude Code itself (the
 * command is sent to it as a message); the app's agent's session is compacted by the server, and the answer (the
 * estimated tokens before and after) is recorded in the session's history and drawn as a divider from there.
 */
import type { ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ComposerMenuItem } from '@cuckcode/chat-ui';
import { useToast } from '@cuckcode/ui';
import type { CodeSessionEngine, CompactCodeSessionResult } from '../../../../api/contract/index.ts';
import type { ApiClient } from '../../../../api/index.ts';
import { toApiErrorBody } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { useUltrareviewActions, type UltrareviewApi } from './ultrareview/use-ultrareview.tsx';

type SessionActionsApi = Pick<ApiClient, 'getCodeSessionRunsOn' | 'setCodeSessionRunsOn' | 'compactCodeSession'> &
  UltrareviewApi;

export interface SessionActions {
  readonly rows: readonly ComposerMenuItem[];
  /**
   * Who answers the session's turns, read live (the runs-on answer this hook's switch refreshes): the model menu reads
   * it, never the session record loaded with the page (2026-11-28: after the switch the menu kept the app's models and
   * Auto routing, so the person could not tell API models from Claude Code's). Undefined until it is read.
   */
  readonly engine: CodeSessionEngine | undefined;
  /** `/compact [focus]`: true when it was taken (the composer clears). */
  readonly compact: (focus: string) => boolean;
  /** Claude Code's Ultrareview (./ultrareview/, 2026-11-28): its dialog and the latest review's line, or null. */
  readonly ultrareview: ReactNode;
}

/** Claude Code's own command (machine text: what the engine is sent, never shown). */
const CLAUDE_COMPACT = '/compact' as const;

export const tokens = (count: number): string => (count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count));

export function useSessionActions(
  api: SessionActionsApi,
  session: { readonly id: string; readonly projectless?: boolean } | null,
  running: boolean,
  /** Sends a message to the agent (Claude Code's `/compact` goes this way). */
  send: (content: string) => void,
  /** Reloads the transcript (the divider is part of the session's history). */
  reload: () => void,
): SessionActions {
  const t = useCopy();
  const toast = useToast();
  const client = useQueryClient();
  const sessionId = session?.id ?? '';
  const runsOn = useQuery({
    queryKey: ['code', 'session-runs-on', sessionId, false],
    queryFn: ({ signal }) => api.getCodeSessionRunsOn(sessionId, { signal }),
    enabled: session !== null,
    retry: false,
  });
  const onClaude = runsOn.data?.engine.kind === 'claude-code';
  const harnessEngine = runsOn.data?.engine.kind === 'harness' ? runsOn.data.engine : null;
  const carry = useMutation({
    mutationFn: (carryConversation: boolean) => api.setCodeSessionRunsOn(sessionId, { peer: null, carryConversation }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['code', 'session-runs-on', sessionId] }),
    onError: (error) => {
      toast.show({
        title: t('code.agent.options.claudeCodeSwitchFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  const ultracode = useMutation({
    mutationFn: (on: boolean) => api.setCodeSessionRunsOn(sessionId, { peer: null, ultracode: on }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['code', 'session-runs-on', sessionId] }),
    onError: (error) => {
      toast.show({
        title: t('code.agent.options.claudeCodeSwitchFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  const done = useMutation({
    mutationFn: (focus: string) => api.compactCodeSession(sessionId, focus === '' ? {} : { focus }),
    onSuccess: (result: CompactCodeSessionResult) => {
      if (!result.compacted) {
        toast.show({ title: t('code.agent.options.compactNothing') });
        return;
      }
      const label = { before: tokens(result.tokensBefore), after: tokens(result.tokensAfter) };
      toast.show({ title: t('code.agent.options.compactDone', label) });
      // The divider comes from the session's history: reload it (the server lists the compaction with the messages).
      reload();
    },
    onError: (error) => {
      toast.show({
        title: t('code.agent.options.compactFailed', { reason: toApiErrorBody(error).message }),
        tone: 'danger',
      });
    },
  });
  const compact = (focus: string): boolean => {
    if (session === null) return false;
    if (running) {
      toast.show({ title: t('code.agent.options.compactWhileRunning') });
      return true;
    }
    if (onClaude) send(focus === '' ? CLAUDE_COMPACT : `${CLAUDE_COMPACT} ${focus}`);
    else done.mutate(focus.trim());
    return true;
  };
  const switchable = runsOn.data?.peer === null && runsOn.data.machine === null;
  // Changed while a reply runs (2026-11-29): the server keeps it for the next reply, and the row says so.
  const pending = runsOn.data?.pending;
  const later = running ? { description: t('code.agent.options.afterTurn') } : {};
  // Ultrareview on a session on Claude Code here, in a project (a projectless chat has no repository to review).
  const review = useUltrareviewActions(api, {
    sessionId: session?.id ?? null,
    reviewable: switchable && onClaude && session?.projectless !== true,
    running,
    account: runsOn.data?.engine.kind === 'claude-code' ? runsOn.data.engine.account.label : '',
    send,
  });
  const rows: ComposerMenuItem[] =
    session === null
      ? []
      : [
          // Which harness answers is the chat's Harness menu (../../../../app/code/harness/HarnessMenu.tsx, 2026-11-28); here,
          // only what Claude Code itself takes, and only while it answers.
          // Another harness (OpenCode, Codex) is told the conversation the same way (the same per-session switch).
          ...(switchable && harnessEngine !== null
            ? [
                {
                  kind: 'switch' as const,
                  id: 'harness-carry',
                  label: t('code.agent.options.harnessCarry', {
                    name: t(`code.agent.harness.names.${harnessEngine.harness}`),
                  }),
                  checked: carry.isPending
                    ? carry.variables
                    : (pending?.carryConversation ?? runsOn.data?.carryConversation ?? true),
                  onChange: (checked: boolean) => {
                    carry.mutate(checked);
                  },
                  ...later,
                },
              ]
            : []),
          ...(switchable && onClaude
            ? [
                {
                  kind: 'switch' as const,
                  id: 'claude-carry',
                  label: t('code.agent.options.claudeCarry'),
                  checked: carry.isPending
                    ? carry.variables
                    : (pending?.carryConversation ?? runsOn.data?.carryConversation ?? true),
                  onChange: (checked: boolean) => {
                    carry.mutate(checked);
                  },
                  ...later,
                },
                // Claude Code's own Ultracode (2026-11-28): multi-agent workflows for substantive tasks.
                {
                  kind: 'switch' as const,
                  id: 'claude-ultracode',
                  label: t('code.agent.options.ultracode'),
                  checked: ultracode.isPending
                    ? ultracode.variables
                    : (pending?.ultracode ?? runsOn.data?.ultracode ?? false),
                  onChange: (checked: boolean) => {
                    ultracode.mutate(checked);
                  },
                  ...later,
                },
              ]
            : []),
          {
            kind: 'action' as const,
            id: 'compact',
            icon: 'minimize' as const,
            label: t('code.agent.options.compact'),
            onSelect: () => {
              compact('');
            },
          },
        ];
  return { rows: [...rows, ...review.rows], compact, engine: runsOn.data?.engine, ultrareview: review.node };
}
