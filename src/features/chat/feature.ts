/**
 * The chat feature's manifest: its route (`chat` and `chat/:conversationId`, one page) and tab. Enable, disable or
 * reorder it in config/features.ts.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { FEATURES } from '../../../config/features.ts';
import { defineFeature, defineLink } from '../../app/features/manifest.ts';
import { CONVERSATION_PARAM, paths } from '../../app/route-paths.ts';
import { messagePath } from './navigation.ts';
import { messengerConversationsQueryOptions } from './messenger/queries.ts';
import { conversationsQueryOptions, modelsQueryOptions } from './state/queries.ts';

/**
 * The tab has assistant chats only beside the Code tab, whose chats they are (./sessions/chats.ts; read here from the
 * config, as the feature registry is not built yet while this manifest loads). Without it: messages only (D4).
 */
const ASSISTANT_CHATS = (FEATURES as readonly string[]).includes('code') && CAPABILITIES.code.enabled;

export const feature = defineFeature({
  id: 'chat',
  routes: [
    {
      id: 'chat',
      titleKey: 'shell.routes.chat',
      load: () => import('./route.tsx'),
      optionalParam: CONVERSATION_PARAM,
      // The conversation list column (expanded layouts): reserved while the chunk loads, so nothing shifts.
      sidebarKey: 'chat.sidebar.label',
    },
  ],
  nav: { icon: 'routeChat', titleKey: 'shell.routes.chat', navPriority: 50 },
  // The first visit's coach marks (capability `tours.enabled`, remote flag `tours.chat`): New chat (where the
  // list is beside the page), the composer, the model picker (capability `chat.modelPicker`).
  tours: [
    {
      id: 'chat.firstVisit',
      route: 'chat',
      flag: 'tours.chat',
      labelKey: 'chat.tour.label',
      steps: [
        {
          id: 'newChat',
          anchor: 'chat.newChat',
          titleKey: 'chat.tour.newChat.title',
          bodyKey: 'chat.tour.newChat.body',
          side: 'inline-end',
        },
        {
          id: 'composer',
          anchor: 'chat.composer',
          titleKey: 'chat.tour.composer.title',
          bodyKey: 'chat.tour.composer.body',
          side: 'top',
        },
        {
          id: 'model',
          anchor: 'chat.model',
          titleKey: 'chat.tour.model.title',
          bodyKey: 'chat.tour.model.body',
          side: 'top',
        },
      ],
    },
  ],
  // The conversation list as the sidebar first shows it (the assistant conversations; messenger mode's sections
  // beside them) and the composer's model list: what the new-chat screen needs before anything is typed.
  // Deep links (capability `reach.deepLinks`): a conversation, and a message in one (brought into view).
  links: [
    defineLink({ kind: 'conversation', params: ['conversationId'], to: (v) => paths.conversation(v.conversationId) }),
    defineLink({
      kind: 'message',
      params: ['conversationId', 'messageId'],
      to: (v) => messagePath(v.conversationId, v.messageId),
    }),
  ],
  prefetch: ({ queryClient, api }) =>
    Promise.all([
      ASSISTANT_CHATS ? queryClient.infiniteQuery(conversationsQueryOptions(api, '', 'assistant')) : null,
      CAPABILITIES.messaging.enabled ? queryClient.infiniteQuery(messengerConversationsQueryOptions(api)) : null,
      ASSISTANT_CHATS && CAPABILITIES.chat.modelPicker ? queryClient.query(modelsQueryOptions(api)) : null,
    ]),
  // Calls float over every tab (a call ringing, a minimised call): an app-wide layer, only while they ship.
  overlays:
    CAPABILITIES.messaging.enabled && CAPABILITIES.media.calls
      ? [{ id: 'chat.calls', load: () => import('./calls/CallOverlay.tsx') }]
      : [],
  // The page header's "?" opens this article first (help/start-a-conversation.md; capability help.contextual).
  help: ['start-a-conversation'],
});
