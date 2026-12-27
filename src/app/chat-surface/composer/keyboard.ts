/**
 * One keyboard for every chat composer (one-chat step 6, owner decision D5):
 *  - Enter: on a desktop with Settings › General › Send on Enter (default on) Enter sends and Shift+Enter breaks the
 *    line; on touch (a phone, or no fine pointer) Enter is always a newline and the Send button sends
 *    (`useEnterSends`, read by the Chat tab's Composer and the Code tab's AgentComposer alike).
 *  - Escape stops the running reply from anywhere in the chat, not just the field: the transcript, a message's actions,
 *    the composer (`chatStopShortcut`, `useChatStopShortcut`), and only while no dialog, menu or popover is open (they
 *    take Escape first: the registry's yield). Registered in the app-wide registry (src/lib/keyboard.ts), never as an
 *    ad-hoc listener.
 */
import { use, useEffect, useId, useRef } from 'react';
import type { ShortcutDefinition } from '../../../lib/keyboard.ts';
import { useServices } from '../../services.ts';
import { useSettingsQuery } from '../../server-settings.ts';
import { ShortcutsContext } from '../../shell/shortcuts.ts';

/** The key that stops a running reply. */
export const STOP_KEY = 'Escape';

/** This device is used by touch: Enter is a newline there, whatever the setting says. */
export function useTouchKeyboard(): boolean {
  const { platform } = useServices();
  return platform.formFactor === 'mobile' || !platform.finePointer;
}

/** Enter sends here: Send on Enter is on (the default) and this is no touch device. */
export function useEnterSends(): boolean {
  const touch = useTouchKeyboard();
  const sendOnEnter = useSettingsQuery().data?.general.sendOnEnter ?? true;
  return sendOnEnter && !touch;
}

export interface ChatStopShortcut {
  readonly id: string;
  /** Read at keypress time: a reply runs in this chat and focus is inside it. */
  readonly canStop: () => boolean;
  readonly stop: () => void;
}

/** The registry entry for "Escape stops this chat's reply" (no label: a contextual key, not listed in the help). */
export const chatStopShortcut = ({ id, canStop, stop }: ChatStopShortcut): ShortcutDefinition => ({
  id,
  bindings: { default: STOP_KEY },
  when: () => canStop(),
  handler: () => {
    stop();
  },
});

/** What draws a chat's messages (the desk's transcript, the phone's timeline). */
const TRANSCRIPTS = '[data-ui="agent-transcript"], [data-ui="phone-timeline"]';

/**
 * A chat's whole area, from an element inside it: the nearest `[data-chat-scope]`, else the nearest ancestor that also
 * holds the chat's transcript, else the composer itself.
 */
export function chatScopeOf(from: HTMLElement | null): HTMLElement | null {
  if (from === null) return null;
  const marked = from.closest<HTMLElement>('[data-chat-scope]');
  if (marked !== null) return marked;
  for (let node = from.parentElement; node !== null; node = node.parentElement) {
    if (node.querySelector(TRANSCRIPTS) !== null) return node;
  }
  return from.closest<HTMLElement>('[data-ui="agent-composer"]') ?? from;
}

/**
 * Escape stops the reply while `running` and focus is anywhere in the chat around `inside` (chatScopeOf). Each chat
 * registers its own entry, so two chats on one page never stop each other's reply.
 */
export function useChatStopShortcut(
  inside: { readonly current: HTMLElement | null },
  running: boolean,
  stop: () => void,
): void {
  const registry = use(ShortcutsContext);
  const id = `chatSurface.stop.${useId()}`;
  const latest = useRef({ running, stop });
  useEffect(() => {
    latest.current = { running, stop };
  });
  useEffect(() => {
    if (registry === null) return undefined;
    return registry.register(
      chatStopShortcut({
        id,
        canStop: () => {
          const active = document.activeElement;
          return latest.current.running && active !== null && chatScopeOf(inside.current)?.contains(active) === true;
        },
        stop: () => {
          latest.current.stop();
        },
      }),
    );
  }, [registry, id, inside]);
}
