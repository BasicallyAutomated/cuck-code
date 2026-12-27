/**
 * Projectless chats, the endpoints (2026-11-24; the design is ./projectless-runtime.ts):
 *
 *   POST /v1/code/chats                    a new chat with no project: a session in the person's chats container,
 *                                          never a Scratch project (Scratch stays for)
 *   GET  /v1/code/chats                    the person's open chats, newest first (their own: the store reads by owner)
 *   POST /v1/code/chats/:sessionId/move: the session and its subagents, with every turn,
 *                                          into an existing project the person may work in, or a new personal one
 *                                          made the way a Scratch promotion makes one; it then has the project's folder
 *                                          and tools. Refused while it answers.
 *
 * The routes run on the system handle and open their own short transactions (a session's start writes through its
 * own: SQLite has one connection).
 */
import { randomUUID } from 'node:crypto';
import { ledgerFor, type LedgerContext } from '@cuckcode/agent-runtime';
import type {
  CodeSession,
  ListProjectlessChatsResult,
  MoveProjectlessChatRequest,
  StartProjectlessChatRequest,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { enginesRoot } from '../engines/accounts.ts';
import { accountFolders } from '../engines/sign-in.ts';
import { createProject } from '../code/projects-service.ts';
import { openForCode } from '../code/workspace.ts';
import { moveTranscript } from './claude-transcript-move.ts';
import { chatFolderOf, removeChatFolders } from './engine-files.ts';
import { chatsContainerOf, findChatsContainer, isChatsContainer } from './projectless-runtime.ts';
import { workingProjectOf } from './working-project.ts';
import { answeringReply, waitsOnPerson, ownerOf, sessionAnswering, sessionFor, startSession } from './service.ts';
import { asOwner, pgSessionStore, sessionOf } from './store.ts';
import { codeSessionOf } from './view.ts';
import { PINNED_FIRST, pinnedAtOf } from './pin-order.ts';
import { sessionChatSettingsOf, setSessionChatSettings } from './turn-context.ts';
import { setSessionChoice, savedEffortOf } from './choice.ts';
import { pickedAssistant } from '../assistants/store.ts';

const tenantOf = (principal: Principal) => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

/** A projectless chat as the contract shows it: no toolsets, and `projectless`. */
export const asProjectless = (view: CodeSession): CodeSession => ({ ...view, toolsets: [], projectless: true });

/** A new projectless chat (Ask first by default; a mode above the person's ceiling is refused by `startSession`). */
export async function startProjectlessChat(
  services: AppServices,
  principal: Principal,
  body: StartProjectlessChatRequest,
): Promise<CodeSession> {
  const container = await chatsContainerOf(services, principal);
  const session = await startSession(services, principal, container, {
    ...(body.title === undefined || body.title.trim() === '' ? {} : { title: body.title.trim() }),
    mode: body.permissionMode ?? 'ask',
  });
  // A Chat-tab chat's settings from its start (./turn-context.ts); a temporary chat is one from its start only.
  await setSessionChatSettings(services, principal, session.id, body);
  if (body.temporary === true)
    await asOwner(services, ownerOf(principal), (db) =>
      db.updateTable('agent_sessions').set({ temporary: true }).where('id', '=', session.id).execute(),
    );
  // The model picked on the Chat tab's New chat screen (./choice.ts): its turns ask for it, as after `/model`. None
  // picked: the model of the custom assistant it starts with, when it names one (../assistants).
  const assistant = await pickedAssistant(services, principal.userId, body.assistantId ?? null);
  const modelId = body.modelId ?? assistant?.modelId ?? null;
  if (modelId !== null)
    await asOwner(services, ownerOf(principal), (db) => setSessionChoice(db, session.id, { modelId }));
  const settings = await asOwner(services, ownerOf(principal), (db) => sessionChatSettingsOf(db, session.id));
  return asProjectless({ ...codeSessionOf(session, 0, 'server'), modelId, effort: null, ...settings });
}

/** The person's open projectless chats, newest first (none until their first: no container is made by a read). */
export async function listProjectlessChats(
  services: AppServices,
  principal: Principal,
): Promise<ListProjectlessChatsResult> {
  const container = await findChatsContainer(services, principal);
  if (container === null) return { chats: [] };
  const owner = ownerOf(principal);
  const rows = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_sessions')
      .selectAll()
      .where('user_id', '=', owner.userId)
      .where('project_id', '=', container)
      .where('parent_id', 'is', null)
      .where('status', '<>', 'closed')
      // Pinned first, the newest pin first (./pins.ts), then the most recently active.
      .orderBy(PINNED_FIRST)
      .orderBy('pinned_at', 'desc')
      .orderBy('updated_at', 'desc')
      .orderBy('id', 'desc')
      .limit(200)
      .execute(),
  );
  const store = pgSessionStore({ services, owner, newId: randomUUID });
  const countOf = async (id: string): Promise<number> => (await store.listTurns(id, { limit: 1000 })).length * 2;
  return {
    chats: await Promise.all(
      rows.map(async (row) =>
        asProjectless({
          ...codeSessionOf(
            sessionOf(row),
            await countOf(row.id),
            row.tool_host,
            answeringReply(services, row.id),
            null,
            waitsOnPerson(services, row.id),
          ),
          modelId: row.model_id,
          effort: savedEffortOf(row),
          pinnedAt: pinnedAtOf(row),
        }),
      ),
    ),
  };
}

/** The ledger context with its project replaced (a session's calls bill under the project it now belongs to). */
function movedLedger(ledger: unknown, sessionId: string, projectId: string): LedgerContext {
  const parsed = (typeof ledger === 'string' ? JSON.parse(ledger) : ledger) as LedgerContext | null;
  if (parsed !== null && typeof parsed === 'object' && 'projectId' in parsed) return { ...parsed, projectId };
  return ledgerFor(sessionId, projectId, null, null);
}

/** "Move into a project…" (see the file header). Answers the moved session, now a project's. */
export async function moveProjectlessChat(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  body: MoveProjectlessChatRequest,
): Promise<CodeSession> {
  if (!isUuid(sessionId)) throw notFound('The session');
  const owner = ownerOf(principal);
  // The person's own chat only (the session store reads by id): anybody else's is not found.
  const mine = await asOwner(services, owner, (db) =>
    db
      .selectFrom('agent_sessions')
      .select('id')
      .where('id', '=', sessionId)
      .where('user_id', '=', owner.userId)
      .executeTakeFirst(),
  );
  if (mine === undefined) throw notFound('The session');
  const session = await sessionFor(services, principal, sessionId);
  if (session.parentId !== null || !(await isChatsContainer(services, session.projectId)))
    throw conflict('That session is not a chat without a project.');
  if (session.status === 'closed') throw conflict('This chat is closed.');
  if (sessionAnswering(services, session.id)) throw conflict('This chat is answering: stop it first.');
  const targetProject =
    body.to === 'project'
      ? await withTenant(services.db, tenantOf(principal), (db) =>
          openForCode(db, services, principal, body.projectId, 'work'),
        )
      : await withTenant(services.db, tenantOf(principal), (db) =>
          createProject(db, services, principal, {
            name: body.name,
            scope: 'personal',
            source: { kind: 'empty' },
          }),
        );
  const target = targetProject.id;
  const now = services.now();
  await asOwner(services, owner, async (db) => {
    // The session and every subagent under it (their turns, events and cards follow them by session id).
    const moving = [session.id];
    // An array iterator reads the length at each step, so the children pushed here are walked too.
    for (const parent of moving) {
      const children = await db
        .selectFrom('agent_sessions')
        .select('id')
        .where('user_id', '=', owner.userId)
        .where('parent_id', '=', parent)
        .execute();
      moving.push(...children.map((row) => row.id));
    }
    const rows = await db
      .selectFrom('agent_sessions')
      .select(['id', 'ledger'])
      .where('user_id', '=', owner.userId)
      .where('id', 'in', moving)
      .execute();
    for (const row of rows) {
      await db
        .updateTable('agent_sessions')
        .set({
          project_id: target,
          ledger: JSON.stringify(movedLedger(row.ledger, row.id, target)),
          updated_at: now,
        })
        .where('id', '=', row.id)
        .where('user_id', '=', owner.userId)
        .execute();
    }
  });
  await carryClaudeTranscripts(services, principal, session.id, await projectDirOf(services, principal, target));
  const moved = await sessionFor(services, principal, session.id);
  const turns = await pgSessionStore({ services, owner, newId: randomUUID }).listTurns(moved.id, { limit: 1000 });
  return codeSessionOf(moved, turns.length * 2, 'server');
}

/**
 * Whether a session read should say `projectless` (its project is a chats container), and then the project it works in
 * (./working-project.ts) when the reader is known.
 */
export async function viewOf(services: AppServices, view: CodeSession, principal?: Principal): Promise<CodeSession> {
  if (!(await isChatsContainer(services, view.projectId))) return view;
  const projectless = asProjectless(view);
  return principal === undefined
    ? projectless
    : { ...projectless, workingProject: await workingProjectOf(services, principal, view.id) };
}

/** The folder of project `projectId` (the person may work in it: they just moved a chat there). */
async function projectDirOf(services: AppServices, principal: Principal, projectId: string): Promise<string | null> {
  try {
    return (
      await withTenant(services.db, tenantOf(principal), (db) =>
        openForCode(db, services, principal, projectId, 'work'),
      )
    ).dir;
  } catch (error) {
    services.log.warn({ err: error, projectId }, 'sessions: the moved chat’s project folder was not read');
    return null;
  }
}

/**
 * The chat's Claude Code conversations go with it (./claude-transcript-move.ts): each account's transcript is copied
 * into the project folder's name with its cwd rewritten, so the next turn resumes there. The chat's own folder is then
 * removed. Never fails the move: a transcript that is not carried leaves the next turn a fresh Claude Code session
 * with the handoff summary.
 */
async function carryClaudeTranscripts(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  projectDir: string | null,
): Promise<void> {
  const owner = ownerOf(principal);
  const oldDir = chatFolderOf(services, sessionId);
  try {
    if (projectDir !== null && owner.orgId !== null) {
      const rows = await asOwner(services, owner, (db) =>
        db
          .$extendTables<{
            engine_claude_sessions: { session_id: string; account_id: string; engine_session_id: string };
          }>()
          .selectFrom('engine_claude_sessions')
          .select(['account_id', 'engine_session_id'])
          .where('session_id', '=', sessionId)
          .execute(),
      );
      for (const row of rows)
        await moveTranscript(
          accountFolders(enginesRoot(services), owner.orgId, row.account_id).config,
          row.engine_session_id,
          oldDir,
          projectDir,
        );
    }
  } catch (error) {
    services.log.warn({ err: error, sessionId }, 'sessions: a moved chat’s Claude Code transcript was not carried');
  }
  await removeChatFolders(services, [sessionId]);
}
