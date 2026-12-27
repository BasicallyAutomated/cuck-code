/**
 * An assistant chat's agent (decided 2026-11-20, "Full agent"). Every reply of an assistant chat is a turn of an
 * agent session, the same one a Code session is: the same runtime (../sessions/service.ts › `reply`, the one turn
 * engine), the same tool catalogue (files, shell, machines, fleet, ssh, web, git, runs, …), the same approval modes
 * (Ask first by default; the person's ceiling applies, and the chat's tools menu switches it) and the same prompts,
 * filed on the Approvals page and answered on the card (`actOnCodePart` with the session's id) or there.
 *
 * A new chat's session is PROJECTLESS (2026-11-24, ../sessions/projectless-runtime.ts): it lives in the person's
 * hidden chats container, made at the chat's first reply and kept as `chat_conversations.agent_session_id`, with no
 * folder, no file, git or sandbox tools, and never a Scratch project. (`moveProjectlessChat`)
 * moves that session, with its history, into a project; the chat then has the project's folder and tools. A chat
 * started before 2026-11-24 keeps the Scratch project it was given (P.20).
 *
 * What stays the chat's own:
 *  - the message tree: a reply's history is the branch the person sees (`offBranch`: the turns of other versions leave
 *    it), so regenerate, edit and version switches keep working as before;
 *  - personalization and the chat's knowledge passages (./context.ts › `chatSections`), as opening sections;
 *  - memory: on only when the account, the chat and a non-temporary chat all allow it (the session's memory then gives
 *    the fixed block, the per-turn notes and the memory tools); a session behind a chat is never learned from as a
 *    session (../memory/learning/sources.ts): the chat is the source, under the chat's rules, so a temporary chat is
 *    never learned from;
 *  - billing: the ledger feature `chat`, the app's own pools (a chat belongs to no project), as a plain reply was.
 */
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { MessagePart, PermissionMode } from '../../../src/api/contract/index.ts';
import { MODES, withinCeiling, type ContextSection, type ModelPort } from '@cuckcode/agent-runtime';
import type { Principal } from '../../core/auth/principal.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { modulesRun } from '../../core/running-modules.ts';
import { openForCode } from '../code/workspace.ts';
import { isChatsContainer } from '../sessions/projectless-runtime.ts';
import { startProjectlessChat } from '../sessions/projectless.ts';
import { ParkedError } from '../accounts/billing.ts';
import { hostingOf, tenantModelPort } from '../sessions/hosting.ts';
import type { EngineTurnFile } from '../sessions/claude-turn.ts';
import { ceilingOf, ownerOf, replyIdsOf, sessionFor, type ChatTurnWiring } from '../sessions/service.ts';
import { asOwner } from '../sessions/store.ts';
import { isShowablePicture, pictureMarker, withPictures } from './projectless-pictures.ts';
import { CHAT_FEATURE_KEY, chatBillingSeam } from './billing.ts';
import { chatDb, type ConversationRow, type MessageRow } from './repo.ts';

/** The modules the chat's agent runs on: the sessions, the code projects and the Scratch projects. */
const AGENT_MODULES = ['sessions', 'code-projects', 'project-folders'] as const;

/** Whether this app can run a chat's agent (a build without the sessions has none: its chats answer `unavailable`). */
export const chatAgentRuns = (services: AppServices): boolean => modulesRun(services, AGENT_MODULES);

/** The approval modes `principal` may pick for a chat's agent (lowest first): those within their ceiling. */
export function agentModesFor(principal: Principal): readonly PermissionMode[] {
  const ceiling = ceilingOf(principal);
  return MODES.filter((mode) => withinCeiling(mode, ceiling));
}

/** The session id of a conversation's agent when it has one that is still open, else null. */
export async function openAgentSession(
  services: AppServices,
  principal: Principal,
  conversation: Pick<ConversationRow, 'agent_session_id'>,
): Promise<string | null> {
  const id = conversation.agent_session_id;
  if (id === null) return null;
  try {
    const session = await sessionFor(services, principal, id);
    return session.status === 'closed' ? null : session.id;
  } catch {
    return null; // gone (its project was deleted): the next reply starts a new one
  }
}

/**
 * Whether the conversation's agent works without a project: a chat with no session yet (its first reply starts a
 * projectless one), or one whose session is in the person's chats container.
 */
export async function agentProjectless(
  services: AppServices,
  principal: Principal,
  sessionId: string | null,
): Promise<boolean> {
  if (sessionId === null) return true;
  const session = await sessionFor(services, principal, sessionId).catch(() => null);
  return session === null || (await isChatsContainer(services, session.projectId));
}

/**
 * The conversation's agent session, started (projectless: never a Scratch project) when it has none. Runs on the app's handle,
 * never inside a request's transaction: the start writes through its own (SQLite has one connection).
 */
export async function ensureAgentSession(
  services: AppServices,
  principal: Principal,
  conversation: ConversationRow,
): Promise<string> {
  if (!chatAgentRuns(services))
    throw new HttpError('unavailable', 'This app has no agent sessions, so the assistant cannot answer.');
  const open = await openAgentSession(services, principal, conversation);
  if (open !== null) return open;
  // Its tools run on this app (the person's machines, the web, AutoHUB), never a client's; it has no folder.
  const started = await startProjectlessChat(services, principal, {
    title: conversation.untitled ? 'Chat' : conversation.title,
    permissionMode: conversation.agent_mode,
  });
  await chatDb(services.db)
    .updateTable('chat_conversations')
    .set({ agent_session_id: started.id })
    .where('id', '=', conversation.id)
    .execute();
  return started.id;
}

/**
 * The turns of the session that are not on the chat's shown branch before this reply: those whose reply (their run
 * key, the chat's assistant message id) is not one of `path`'s. A turn the import made from the chat's words (one
 * chat, step 14e: no run key, its id is the chat reply's or the unanswered words') is named by its id.
 */
export async function offBranchTurns(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  path: readonly Pick<MessageRow, 'id' | 'role'>[],
): Promise<ReadonlySet<string>> {
  const shown = new Set(path.map((row) => row.id));
  const replies = await replyIdsOf(services, ownerOf(principal), sessionId);
  const off = new Set<string>();
  for (const turnId of await sessionTurnIds(services, principal, sessionId))
    if (!shown.has(replies.get(turnId) ?? turnId)) off.add(turnId);
  return off;
}

/** Every turn id of the session (an imported turn has no run key: ../sessions/chat-import.ts). */
async function sessionTurnIds(services: AppServices, principal: Principal, sessionId: string): Promise<string[]> {
  const rows = await asOwner(services, ownerOf(principal), (db) =>
    db.selectFrom('agent_turns').select('id').where('session_id', '=', sessionId).execute(),
  );
  return rows.map((row) => row.id);
}

/** A chat turn's wiring, and the refusal its payer gave when no account could pay (the reply's typed error). */
export interface ChatTurn {
  readonly wiring: ChatTurnWiring;
  readonly parked: () => ParkedError | null;
}

/** The chat's pieces of one turn (./stream.ts), given its sections and memory switch. */
export async function chatTurnWiring(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  path: readonly Pick<MessageRow, 'id' | 'role'>[],
  context: {
    readonly sections: (signal: AbortSignal) => Promise<readonly ContextSection[]>;
    readonly memory: boolean;
  },
): Promise<ChatTurn> {
  const providerFor = chatBillingSeam.providerFor;
  // The MUTANT of verify-chat-billing (`viaGateway`): the reply paid off the chat's payer (the session's own port: the
  // agent's feature, the project's pool), which the verify must catch. Never set by the app.
  const payer = chatBillingSeam.viaGateway
    ? hostingOf(services).model(principal)
    : tenantModelPort(services, principal, {
        featureKey: CHAT_FEATURE_KEY,
        noProject: true,
        ...(providerFor === undefined ? {} : { providerFor }),
      });
  const orgId = principal.org?.id ?? null;
  let parked: ParkedError | null = null;
  const model: ModelPort = {
    async *stream(request) {
      try {
        yield* payer.stream(request);
      } catch (error) {
        if (error instanceof ParkedError && !chatBillingSeam.viaGateway) parked = error;
        throw error;
      }
    },
  };
  return {
    wiring: {
      sections: context.sections,
      memory: context.memory,
      offBranch: await offBranchTurns(services, principal, sessionId, path),
      // A projectless chat has no folder to open a picture from: its pictures reach the model as image blocks.
      model:
        orgId === null || !(await agentProjectless(services, principal, sessionId))
          ? model
          : withPictures(services, orgId, model),
    },
    parked: () => parked,
  };
}

/** The folder of the chat's project the person's files are put in for the agent (a chat with a project). */
export const ATTACHMENTS_FOLDER = 'attachments';
/** A file larger than this stays a name only (the agent is told it was not copied). */
const MAX_COPIED_BYTES = 50 * 1024 * 1024;

const partsOf = (row: Pick<MessageRow, 'parts'>): readonly MessagePart[] =>
  (typeof row.parts === 'string' ? (JSON.parse(row.parts) as MessagePart[]) : row.parts) ?? [];

/** A file name safe in one folder: letters, digits, dots, dashes and underscores. */
const safeName = (name: string): string =>
  name
    .replace(/[^\w.-]+/g, '_')
    .replace(/^\.+/, '_')
    .slice(0, 120) || 'file';

/**
 * The person's attached files for a turn on Claude Code (../sessions/claude-turn.ts): each opened from storage only
 * when the turn writes it to its folder outside the project. None: an empty list.
 */
export function attachedFiles(
  services: AppServices,
  message: Pick<MessageRow, 'parts' | 'org_id'>,
): readonly EngineTurnFile[] {
  return partsOf(message).flatMap((part) =>
    part.type === 'attachment'
      ? [
          {
            name: part.attachment.name,
            mimeType: part.attachment.mimeType,
            sizeBytes: part.attachment.sizeBytes,
            open: () => services.storage.get(`${message.org_id}/${part.attachment.id}`),
          },
        ]
      : [],
  );
}

/**
 * The person's message as the agent's turn input: their words, then each attached file, which is put in the chat's
 * folder (`attachments/`) so the agent opens it with its own tools (`read_image` sees a picture, `read_file` reads a
 * text). A file that cannot be copied is named, and the agent is told so.
 */
export async function turnInput(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  message: Pick<MessageRow, 'content' | 'parts' | 'org_id'>,
): Promise<string> {
  const files = partsOf(message).flatMap((part) => (part.type === 'attachment' ? [part.attachment] : []));
  if (files.length === 0) return message.content;
  const session = await sessionFor(services, principal, sessionId);
  if (await isChatsContainer(services, session.projectId)) return projectlessInput(services, message, files);
  const owner = ownerOf(principal);
  const project = await withTenant(services.db, owner, (db) =>
    openForCode(db, services, principal, session.projectId, 'work'),
  );
  const folder = path.join(project.dir, ATTACHMENTS_FOLDER);
  const lines: string[] = [];
  for (const file of files) {
    const relative = `${ATTACHMENTS_FOLDER}/${file.id.slice(0, 8)}-${safeName(file.name)}`;
    if (file.sizeBytes > MAX_COPIED_BYTES) {
      lines.push(`- ${file.name} (${file.mimeType}): too large to copy into your folder`);
      continue;
    }
    try {
      await mkdir(folder, { recursive: true });
      await pipeline(
        await services.storage.get(`${message.org_id}/${file.id}`),
        createWriteStream(path.join(project.dir, relative)),
      );
      lines.push(`- ${file.name} (${file.mimeType}): in your folder at ${relative}`);
    } catch (error) {
      services.log.warn({ err: error, attachmentId: file.id }, 'chat: an attachment could not be put in the folder');
      lines.push(`- ${file.name} (${file.mimeType}): could not be copied into your folder`);
    }
  }
  return `${message.content}\n\nThe person attached:\n${lines.join('\n')}`;
}

/** The most of a text file a projectless chat's turn carries inline (it has no folder to put the file in). */
const MAX_INLINE_BYTES = 100 * 1024;
const TEXT_TYPES = /^(text\/|application\/(json|xml|yaml|x-yaml|javascript|typescript|toml|csv|x-sh|sql))/;

/**
 * A projectless chat's turn input with the person's files (it has no folder to put them in): a text file's words go
 * inline (up to MAX_INLINE_BYTES), any other file is named, and the agent is told that "Move into a project…" lets it
 * open those.
 */
async function projectlessInput(
  services: AppServices,
  message: Pick<MessageRow, 'content' | 'org_id'>,
  files: readonly Extract<MessagePart, { type: 'attachment' }>['attachment'][],
): Promise<string> {
  const lines: string[] = [];
  for (const file of files) {
    if (isShowablePicture(file)) {
      lines.push(
        `- ${file.name} (${file.mimeType}): a picture, shown to you with this message ${pictureMarker(file.id)}`,
      );
      continue;
    }
    // A zip can come in as a new project (2026-12-11: the projectless chat imports projects): its upload id.
    if (/\.zip$/i.test(file.name) || /zip/i.test(file.mimeType)) {
      lines.push(
        `- ${file.name} (${file.mimeType}): not readable here (this reply has no folder), upload id ${file.id}. To bring it in as a new project, call import_project with kind "zip" and uploadId "${file.id}".`,
      );
      continue;
    }
    if (!TEXT_TYPES.test(file.mimeType) || file.sizeBytes > MAX_INLINE_BYTES) {
      lines.push(
        `- ${file.name} (${file.mimeType}): not readable here (this reply has no folder). To work with it in one of the person's projects, call work_in_project.`,
      );
      continue;
    }
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of await services.storage.get(`${message.org_id}/${file.id}`))
        chunks.push(Buffer.from(chunk as Uint8Array));
      lines.push(`- ${file.name} (${file.mimeType}):\n\`\`\`\n${Buffer.concat(chunks).toString('utf8')}\n\`\`\``);
    } catch (error) {
      services.log.warn({ err: error, attachmentId: file.id }, 'chat: an attachment could not be read');
      lines.push(`- ${file.name} (${file.mimeType}): could not be read`);
    }
  }
  return `${message.content}\n\nThe person attached:\n${lines.join('\n')}`;
}

/**
 * What was said on the branch before the chat had an agent (replies that are no turn of its session: a chat from
 * before 2026-11-20), as one opening section, so an old chat continues with its history.
 */
export async function earlierSection(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  path: readonly Pick<MessageRow, 'id' | 'role' | 'content'>[],
): Promise<ContextSection | null> {
  // A reply that ran as a turn, or one the import made a turn of (its id is the reply's), is in the history already.
  const turns = new Set([
    ...(await replyIdsOf(services, ownerOf(principal), sessionId)).values(),
    ...(await sessionTurnIds(services, principal, sessionId)),
  ]);
  const lines: string[] = [];
  for (const [index, row] of path.entries()) {
    if (row.role !== 'assistant' || turns.has(row.id) || row.content.trim() === '') continue;
    const asked = path[index - 1];
    if (asked?.role === 'user') lines.push(`Person: ${asked.content.trim()}`);
    lines.push(`Assistant: ${row.content.trim()}`);
  }
  if (lines.length === 0) return null;
  return {
    kind: 'instructions',
    label: 'Earlier in this chat',
    text: `The conversation so far, before you had tools in it (oldest first):\n\n${lines.join('\n\n')}`,
  };
}
