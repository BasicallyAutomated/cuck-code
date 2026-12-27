/**
 * The Code tab's draft keys in the one draft store (src/app/chat-surface/composer/drafts.ts): a composer that writes to
 * a Code session (../views/ComposerArea.tsx: a project's agent column, a projectless chat, the phone's chat) keeps its
 * words under the session's id, or its project's `NEW_SESSION_DRAFT` before one is open.
 */

/** The draft of a composer with no session open yet (session ids never start with '#'). */
export const NEW_SESSION_DRAFT = '#new';

/** A composer's draft key: the open session's id, or its project's not-yet-started session. */
export const sessionDraftKey = (sessionId: string | null | undefined, projectId: string): string =>
  sessionId ?? `${NEW_SESSION_DRAFT}:${projectId}`;
