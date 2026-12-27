/**
 * The chat's side of the plugin extension points (capability `plugins.runtime`): the composer a plugin may write into
 * (`composer.write`; it never sends) and the open conversation it may see (`conversations.read`). A message's plugin
 * actions are the one chat's (src/app/chat-surface/actions/more-items.tsx). Each hook is chosen once at module scope
 * from the switch, so with plugins off the chat bundles none of the runtime.
 */
import { useEffect } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { registerComposerTarget, registerConversationContext } from '../../app/plugins/index.ts';

/** Lets a plugin append text to this composer's draft while it is on screen. */
export const useComposerPluginTarget: (append: (text: string) => void) => void = CAPABILITIES.plugins.runtime
  ? (append) => {
      useEffect(
        () =>
          registerComposerTarget((text) => {
            append(text);
            return true;
          }),
        [append],
      );
    }
  : () => undefined;

/** Lets a plugin with `conversations.read` see the open conversation's id and title. */
export const useConversationPluginContext: (conversationId: string, title: string | undefined) => void = CAPABILITIES
  .plugins.runtime
  ? (conversationId, title) => {
      useEffect(
        () => registerConversationContext(() => ({ id: conversationId, title: title ?? '' })),
        [conversationId, title],
      );
    }
  : () => undefined;
