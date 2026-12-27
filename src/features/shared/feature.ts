/**
 * The shared-chat viewer's manifest (no tab: reached by a share link, `/shared/<token>`; contract
 * src/api/contract/sharing.ts, capability `sharing.conversations` makes the links in a chat's Share). Read only: the
 * engine's links are view only. Enable or disable it in config/features.ts; without it a chat's Share copies the token
 * alone (src/features/chat/sharing/ShareAction.tsx).
 */
import { defineFeature } from '../../app/features/manifest.ts';
import { TOKEN_PARAM } from './params.ts';

export const feature = defineFeature({
  id: 'shared',
  // Its catalog (src/copy/en/shared.ts) loads with its code, not at start-up.
  copy: () => import('../../copy/en/shared.ts'),
  routes: [
    { id: 'shared', titleKey: 'shell.routes.shared', load: () => import('./route.tsx'), optionalParam: TOKEN_PARAM },
  ],
});
