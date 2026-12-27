/**
 * What the chat uses in place of messenger mode's hooks when `CAPABILITIES.messaging.enabled` is off. The call sites
 * pick the hook with that switch (`const useX = CAPABILITIES.messaging.enabled ? useMessengerX : useInertX`), so a
 * build with the switch off folds the choice and drops messenger mode's modules; these import only types.
 */
import type { ChatRuntime } from '../state/runtime.ts';
import type { ConversationMessenger, ConversationMessengerOptions } from './use-conversation-messenger.tsx';

const NONE: ConversationMessenger = {
  view: null,
  rowActions: undefined,
  composer: undefined,
  send: () => false,
  title: null,
  headerActions: null,
  banner: null,
  typing: null,
  sidePanel: null,
  overlays: null,
  mentionHandles: null,
};

export function useInertConversationMessenger(_options: ConversationMessengerOptions): ConversationMessenger {
  return NONE;
}

export function useInertLive(_runtime: ChatRuntime): void {
  // Nothing to subscribe to.
}

export function useInertOpenDirect(_runtime: ChatRuntime): boolean {
  return false;
}
