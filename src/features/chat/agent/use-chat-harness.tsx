/**
 * Which harness answers a new chat (2026-11-30): the
 * Code tab's own Harness menu (src/app/code/harness, one shared component) on /chat, before the chat exists. The pick
 * is held, and the started chat's session is put on it (`setCodeSessionRunsOn`) before its first message is sent; an
 * open chat has the one chat's own Harness menu (the Code tab's projectless page).
 *
 * While another harness answers, the composer's catalogue model is not named: the harness runs its own model (a
 * message naming another vendor's model would run on this app's agent instead: server/features/sessions/
 * on-claude-code.ts › `modelRunsOnClaude`). `ownsModel` says so; the new chat leaves the model out.
 *
 * Harnesses are Code-workspace sessions (`CAPABILITIES.code.enabled`): with it off, nothing shows and nothing is asked.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { ChatHarnessId } from '../../../api/contract/index.ts';
import { runsOnRequestFor, type UnstartedHarness } from '../../../app/code/harness/harnesses.ts';
import { useServices } from '../../../app/services.ts';
import { ChatHarnessMenus } from './ChatHarnessMenus.tsx';

export interface NewChatHarness {
  /** The header's Harness menu, or null. */
  readonly action: ReactNode;
  /** True: the held pick is another harness than this app's agent (the first message names no catalogue model). */
  readonly ownsModel: boolean;
  /** Puts the new chat (../sessions/chats.ts) on the held harness before its first message (nothing to do on this app's agent). */
  readonly applyToSession: (sessionId: string) => Promise<void>;
}

const NO_NEW_HARNESS: NewChatHarness = {
  action: null,
  ownsModel: false,
  applyToSession: () => Promise.resolve(),
};

function useHeldHarness(compact: boolean): NewChatHarness {
  const { api } = useServices();
  const [held, setHeld] = useState<ChatHarnessId>('cuck-code');
  return useMemo(() => {
    const unstarted: UnstartedHarness = {
      harness: held,
      onPick: (picked) => {
        setHeld(picked);
        return Promise.resolve();
      },
    };
    return {
      action: <ChatHarnessMenus sessionId={null} running={false} compact={compact} unstarted={unstarted} />,
      ownsModel: held !== 'cuck-code',
      applyToSession: async (sessionId) => {
        if (held !== 'cuck-code') await api.setCodeSessionRunsOn(sessionId, runsOnRequestFor(held));
      },
    };
  }, [api, compact, held]);
}

const useNoHeldHarness = (_compact: boolean): NewChatHarness => NO_NEW_HARNESS;

/** /chat before the conversation exists: the held pick (see the file header); inert without the Code workspace. */
export const useNewChatHarness = CAPABILITIES.code.enabled ? useHeldHarness : useNoHeldHarness;
