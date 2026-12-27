/**
 * The one chat's surface for a host page (./types.ts): whether the app has one, and the surface itself, loaded on
 * first use (its chunk and its feature's catalog) behind the host's placeholder.
 */
import { lazy, Suspense, type ReactNode } from 'react';
import { SESSION_CHAT } from './offer.ts';
import type { SessionChatProps } from './types.ts';

export type {
  FeatureSessionChat,
  SessionChatHost,
  SessionChatLink,
  SessionChatOpening,
  SessionChatProps,
} from './types.ts';

const offer = SESSION_CHAT;
const Surface = offer === null ? null : lazy(() => offer.load().then((loaded) => ({ default: loaded.SessionChat })));

/** The session's chat, drawn by the offering feature; `pending` while it loads (nothing without a surface). */
export function SessionChat({ pending, ...props }: SessionChatProps & { readonly pending: ReactNode }) {
  if (Surface === null) return null;
  return (
    <Suspense fallback={pending}>
      <Surface {...props} />
    </Suspense>
  );
}
