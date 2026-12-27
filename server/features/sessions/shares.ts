/**
 * A chat on sessions shared by link (one chat, lane 15d: the Chat tab's Share, re-done on the one chat; migration
 * 0036; contract src/api/contract/sharing.ts, where a session id is the conversation it is):
 *
 *   getConversationShare / shareConversation / unshareConversation   the owner's one link: who may open it, its
 *                                                                    snapshot taken (or renewed) now, Stop sharing
 *   getSharedConversation                                            a holder reads the snapshot (a view is counted)
 *   continueSharedConversation                                       refused: these links are view only
 *
 * Only the person's own projectless chats are shared (a project's session is its project's). The link serves a
 * SNAPSHOT, the messages up to its creation or last update (at most SNAPSHOT_MAX, the newest kept; a reply still
 * running is left out), never later ones. Who may open it (`mayViewShare`): its owner; with `org`, the people of the
 * owner's organisation; with `anyone`, anyone signed in to this app (the endpoint is a signed-in one). A revoked link
 * answers `not_found`, as one that never was.
 */
import { randomBytes } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  MAX_PAGE_LIMIT,
  type ConversationShare,
  type Message,
  type ShareConversationRequest,
  type SharedConversation,
  type ShareLink,
  type ShareVisibility,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { forbidden, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { listMessagePage } from './message-pages.ts';
import { isChatsContainer } from './projectless-runtime.ts';
import { sessionFor } from './service.ts';

/** The most messages a snapshot keeps (the newest). */
export const SNAPSHOT_MAX = 400;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
type ShareTables = {
  agent_session_shares: {
    session_id: string;
    token: string;
    visibility: ShareVisibility;
    owner_user_id: string;
    org_id: string | null;
    shared_by_name: string;
    title: string;
    messages: unknown;
    created_at: Date;
    snapshot_at: Date;
    view_count: number;
  };
};

const sharesDb = (db: Kysely<CoreTables>) => db.$extendTables<ShareTables>();
type ShareRow = ShareTables['agent_session_shares'];

const iso = (value: Date | string): string => new Date(value).toISOString();

function linkOf(
  row: Pick<ShareRow, 'session_id' | 'token' | 'visibility' | 'created_at' | 'snapshot_at' | 'view_count'>,
): ShareLink {
  return {
    conversationId: row.session_id,
    token: row.token,
    access: 'view',
    visibility: row.visibility,
    createdAt: iso(row.created_at),
    snapshotAt: iso(row.snapshot_at),
    viewCount: row.view_count,
  };
}

/** Whether `viewer` may open a link (see the header). Pure. */
export function mayViewShare(
  link: { readonly ownerUserId: string; readonly orgId: string | null; readonly visibility: ShareVisibility },
  viewer: { readonly userId: string; readonly orgId: string | null },
): boolean {
  if (viewer.userId === link.ownerUserId || link.visibility === 'anyone') return true;
  return link.orgId !== null && viewer.orgId === link.orgId;
}

/**
 * The person's own projectless chat `sessionId` (the store reads their own; a chats container is one person's), 404
 * for anything else.
 */
async function ownChat(services: AppServices, principal: Principal, sessionId: string) {
  const session = await sessionFor(services, principal, sessionId).catch(() => null);
  if (session === null || !(await isChatsContainer(services, session.projectId))) throw notFound('The conversation');
  return session;
}

/** The chat's messages now, oldest first: its saved turns' pages back to its start (the newest SNAPSHOT_MAX). */
async function snapshotOf(services: AppServices, principal: Principal, sessionId: string): Promise<Message[]> {
  const messages: Message[] = [];
  let before: string | undefined;
  do {
    const page = await listMessagePage(services, principal, sessionId, {
      limit: MAX_PAGE_LIMIT,
      ...(before === undefined ? {} : { before }),
    });
    messages.unshift(...page.data.filter((message) => message.status !== 'streaming'));
    before = page.prevCursor ?? undefined;
  } while (before !== undefined && messages.length < SNAPSHOT_MAX);
  return messages.slice(-SNAPSHOT_MAX);
}

export async function sessionShareOf(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<ConversationShare> {
  await ownChat(services, principal, sessionId);
  const row = await sharesDb(services.db)
    .selectFrom('agent_session_shares')
    .select(['session_id', 'token', 'visibility', 'created_at', 'snapshot_at', 'view_count'])
    .where('session_id', '=', sessionId)
    .executeTakeFirst();
  return { link: row === undefined ? null : linkOf(row) };
}

/** Creates the link, or changes the live one (same token) and takes its snapshot again. */
export async function shareSession(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  body: ShareConversationRequest,
): Promise<ConversationShare> {
  if (body.access !== 'view') throw validation('A chat is shared to view only.');
  const session = await ownChat(services, principal, sessionId);
  const messages = await snapshotOf(services, principal, sessionId);
  const now = services.now();
  const snapshot = {
    visibility: body.visibility,
    title: session.title.slice(0, 500),
    shared_by_name: principal.displayName.slice(0, 200),
    messages: JSON.stringify(messages),
    snapshot_at: now,
  };
  await sharesDb(services.db)
    .insertInto('agent_session_shares')
    .values({
      session_id: sessionId,
      token: randomBytes(24).toString('base64url'),
      owner_user_id: principal.userId,
      org_id: principal.org?.id ?? null,
      created_at: now,
      view_count: 0,
      ...snapshot,
    })
    .onConflict((oc) => oc.column('session_id').doUpdateSet(snapshot))
    .execute();
  return sessionShareOf(services, principal, sessionId);
}

/** Stop sharing: the link stops working at once. */
export async function unshareSession(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<ConversationShare> {
  await ownChat(services, principal, sessionId);
  await sharesDb(services.db).deleteFrom('agent_session_shares').where('session_id', '=', sessionId).execute();
  return { link: null };
}

/** The snapshot a link's holder reads (a view counted); `not_found` for a revoked, unknown or closed-to-them link. */
export async function sharedSession(
  services: AppServices,
  principal: Principal,
  token: string,
): Promise<SharedConversation> {
  const db = sharesDb(services.db);
  const row = await db.selectFrom('agent_session_shares').selectAll().where('token', '=', token).executeTakeFirst();
  const viewer = { userId: principal.userId, orgId: principal.org?.id ?? null };
  if (
    row === undefined ||
    !mayViewShare({ ownerUserId: row.owner_user_id, orgId: row.org_id, visibility: row.visibility }, viewer)
  )
    throw notFound('The shared conversation');
  await db
    .updateTable('agent_session_shares')
    .set((eb) => ({ view_count: eb('view_count', '+', 1) }))
    .where('token', '=', token)
    .execute();
  const messages = (typeof row.messages === 'string' ? JSON.parse(row.messages) : row.messages) as Message[];
  return {
    token: row.token,
    title: row.title,
    sharedByName: row.shared_by_name,
    snapshotAt: iso(row.snapshot_at),
    access: 'view',
    messages,
  };
}

/** A chat on sessions is never copied into another person's chats. */
export function continueShared(): never {
  throw forbidden('This link is view only.');
}
