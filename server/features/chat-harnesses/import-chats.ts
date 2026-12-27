/**
 * `importHarnessChats` (src/api/contract/chat-harnesses.ts): a coding app's FOLDERLESS chats (OpenCode's "global"
 * project) as projectless chats of the person's own (../sessions/projectless.ts: the /code?chat= sessions), each
 * with its words as turns in the order they were said. There is no folder, so no project and no files are made.
 *
 *  - each chat is one new projectless chat titled as the app titled it; a person's message and the answer after it
 *    are one turn (the tools an answer called are named under its words), a message nobody answered a turn on its own;
 *  - every text goes through the one secret scan (a value becomes `[secret:NAME]`), as a project's import does;
 *  - brought in once: a turn's id is made from the person, the app and the chat, so asking again leaves a chat that is
 *    already here (`already`); a chat with no words is left (`empty`).
 */
import { createHash } from 'node:crypto';
import type { ImportHarnessChatsRequest, ImportHarnessChatsResult } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { redactSecretsInText, SecretNames } from '../../core/secrets/text-scan.ts';
import { ImportRefusal } from '../imports/refusal.ts';
import type { ChatImportMessage, PlannedTurn } from '../sessions/chat-import-plan.ts';
import { placeTurn } from '../sessions/chat-import-turns.ts';
import { startProjectlessChat } from '../sessions/projectless.ts';
import { ROOT_TURN, sessionsDb } from '../sessions/store.ts';
import { harnessImportProvider, type HarnessChatWords } from './registry.ts';

/** The longest a chat's title or one message is kept. */
const MAX_TITLE = 200;
const MAX_TEXT = 64 * 1024;

/** A UUID made from the person, the app and the chat's id (and a turn's place in it): stable, so it is written once. */
export function importedTurnId(userId: string, harness: string, chatId: string, index: number): string {
  const hex = createHash('sha256')
    .update(`harness-chat:${userId}:${harness}:${chatId}:${String(index)}`)
    .digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${'89ab'[Number.parseInt(hex.slice(16, 17), 16) % 4] ?? '8'}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

const message = (
  id: string,
  role: 'user' | 'assistant',
  content: string,
  at: number,
  status: ChatImportMessage['status'],
): ChatImportMessage => ({
  id,
  parentId: null,
  activeChildId: null,
  onPath: true,
  role,
  content,
  status,
  model: null,
  thinking: '',
  feedback: null,
  createdAt: at,
});

/** The chat's turns as the plan's turns: each person's message with the answer after it. Pure. */
export function plannedTurnsOf(
  chat: HarnessChatWords,
  turnId: (index: number) => string,
  clean: (text: string) => string,
): PlannedTurn[] {
  const fallback = chat.createdAt ?? 0;
  const pairs: { asked: HarnessChatWords['turns'][number] | null; reply: HarnessChatWords['turns'][number] | null }[] =
    [];
  for (const turn of chat.turns) {
    const last = pairs.at(-1);
    if (turn.role === 'user') pairs.push({ asked: turn, reply: null });
    else if (last?.reply === null) last.reply = turn;
    else pairs.push({ asked: null, reply: turn });
  }
  const planned: PlannedTurn[] = [];
  let parent = ROOT_TURN;
  pairs.forEach((pair, index) => {
    const id = turnId(index);
    const words = (text: string) => clean(text).slice(0, MAX_TEXT);
    const reply = pair.reply;
    const replyText =
      reply === null
        ? ''
        : [words(reply.text), reply.tools.length > 0 ? `Tools it used: ${reply.tools.join(', ')}` : '']
            .filter((part) => part !== '')
            .join('\n\n');
    const at = pair.asked?.at ?? reply?.at ?? fallback;
    planned.push({
      id,
      existing: false,
      asked: message(`${id}:asked`, 'user', pair.asked === null ? '' : words(pair.asked.text), at, 'complete'),
      reply: reply === null ? null : message(id, 'assistant', replyText, reply.at ?? at, 'complete'),
      parentTurnId: parent,
      onPath: true,
      leftBy: null,
    });
    parent = id;
  });
  return planned;
}

export async function importHarnessChats(
  services: AppServices,
  principal: Principal,
  request: ImportHarnessChatsRequest,
): Promise<ImportHarnessChatsResult> {
  const provider = harnessImportProvider(request.harness);
  if (provider?.folderlessChatsOf === undefined)
    throw new ImportRefusal('source_refused', `${request.harness} has no folderless chats to import here.`);
  const chats = await provider.folderlessChatsOf(services, request.project, request.chats);
  const tenant = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const out: ImportHarnessChatsResult['chats'][number][] = [];
  for (const chat of chats) {
    const names = new SecretNames();
    const clean = (text: string): string => redactSecretsInText(text, names).text;
    const title = clean(chat.title.trim()).slice(0, MAX_TITLE);
    const turnId = (index: number) => importedTurnId(principal.userId, request.harness, chat.id, index);
    const plan = plannedTurnsOf(chat, turnId, clean);
    const base = { chatId: chat.id, title, messages: chat.turns.length };
    if (plan.length === 0) {
      out.push({ ...base, sessionId: null, reason: 'empty' });
      continue;
    }
    const first = plan[0]?.id ?? '';
    const known = await withTenant(services.db, tenant, (trx) =>
      sessionsDb(trx).selectFrom('agent_turns').select('session_id').where('id', '=', first).executeTakeFirst(),
    );
    if (known !== undefined) {
      out.push({ ...base, sessionId: known.session_id, reason: 'already' });
      continue;
    }
    const session = await startProjectlessChat(services, principal, { title: title === '' ? 'Imported chat' : title });
    const now = services.now();
    await withTenant(services.db, tenant, async (trx) => {
      for (const turn of plan) await placeTurn(trx, session.id, principal.userId, turn, now);
    });
    out.push({ ...base, sessionId: session.id, reason: null });
  }
  return { chats: out };
}
