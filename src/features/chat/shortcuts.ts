/**
 * Chat keyboard shortcuts, registered in the app-wide registry (src/lib/keyboard.ts) — never as ad-hoc
 * listeners — so they yield to open popups and IME composition like every other shortcut:
 *  - New chat: Mod+N in the native app; on the web Mod+N opens a browser window, so a non-reserved chord
 *    (Mod+Shift+O) is used there. Only where the Chat tab starts assistant chats (./sessions/chats.ts): a build
 *    without the Code tab has messages only (one chat, step 17, D4).
 *  - Focus the composer: Mod+/ (the produced character, so it works on layouts where '/' needs Shift).
 * Escape stops a running reply in the open chat: the one chat's own shortcut (src/app/chat-surface/composer/keyboard.ts).
 */
import { useEffect, useRef } from 'react';
import { t } from '../../copy/index.ts';
import type { ShortcutBindings, ShortcutRegistry } from '../../lib/keyboard.ts';
import { CHATS_ON_SESSIONS } from './sessions/chats.ts';

export const CHAT_SHORTCUT_IDS = {
  newChat: 'chat.newChat',
  focusComposer: 'chat.focusComposer',
} as const;

export const CHAT_SHORTCUT_BINDINGS = {
  newChat: { tauri: 'Mod+N', web: 'Mod+Shift+O' },
  focusComposer: { default: 'Mod+/' },
} as const satisfies Readonly<Record<keyof typeof CHAT_SHORTCUT_IDS, ShortcutBindings>>;

export interface ChatShortcutHandlers {
  readonly newChat: () => void;
  readonly focusComposer: () => void;
}

/** Registers the chat shortcuts for as long as the chat page is mounted (handlers may change freely). */
export function useChatShortcuts(registry: ShortcutRegistry, handlers: ChatShortcutHandlers): void {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });
  useEffect(() => {
    const off = [
      ...(CHATS_ON_SESSIONS
        ? [
            registry.register({
              id: CHAT_SHORTCUT_IDS.newChat,
              bindings: CHAT_SHORTCUT_BINDINGS.newChat,
              label: t('chat.newChat.title'),
              handler: () => {
                latest.current.newChat();
              },
            }),
          ]
        : []),
      registry.register({
        id: CHAT_SHORTCUT_IDS.focusComposer,
        bindings: CHAT_SHORTCUT_BINDINGS.focusComposer,
        label: t('chat.composer.focusShortcut'),
        handler: () => {
          latest.current.focusComposer();
        },
      }),
    ];
    return () => {
      for (const unregister of off) unregister();
    };
  }, [registry]);
}
