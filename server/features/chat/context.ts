/**
 * What an assistant chat uses besides the model (the composer's tools menu; src/api/contract/agents.ts
 * `ConversationContext`), and the opening sections a reply's agent turn is given from it:
 *
 *  - The agent (./agent.ts): every reply runs as a turn of an agent session, the same agent as a Code session, so the
 *    chat has the Code session's whole tool catalogue (its files, commands, machines, fleet, web, …), listed in the
 *    menu as they are, and its approval modes (Ask first by default, within the person's ceiling; the menu switches
 *    the mode, refused above it).
 *  - Personalization (Settings › Personalization, ../settings/module.ts): "about you" and the response style open
 *    every reply; its memory switch is over every chat's.
 *  - Memory (../memory, the same notes Settings › AI memory lists): with memory on for the account AND the chat, and
 *    the chat not temporary, the agent's turn has the session's memory (the person's fixed block, the notes that best
 *    answer the latest message, the memory tools); otherwise none of it. A chat with memory off is never learned from
 *    either (../memory/learning/).
 *  - Knowledge bases (../knowledge-bases): the passages of the chat's knowledge bases that best answer the latest
 *    message.
 *  - Connectors: outside MCP servers reach the agent through the project's own settings (A5.3), never as a chat
 *    switch, so none is listed here (an honest empty list, never a dead switch).
 *
 * Everything here reads in short tenant transactions before the turn starts; none is held across a model call.
 */
import type { ContextSection } from '@cuckcode/agent-runtime';
import {
  knowledgeBaseSearchable,
  type ConversationContext,
  type ConversationContextPatch,
} from '../../../src/api/contract/index.ts';
import {
  conversationContextPatchSchema,
  conversationContextSchema,
  newConversationContextQuerySchema,
  newConversationContextSchema,
} from '../../../src/api/worker/http/agents.ts';
import { signedIn, type Routes, type SignedInContext } from '../../core/http/routes.ts';
import { forbidden, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import { knowledgeDb, listBases } from '../knowledge-bases/repo.ts';
import { knowledgeSections } from '../sessions/turn-context.ts';
import { agentToolsFor, ownerOf, switchMode } from '../sessions/service.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { agentModesFor, agentProjectless, chatAgentRuns, ensureAgentSession, openAgentSession } from './agent.ts';
import { personalizationFor } from '../settings/module.ts';
import { chatDb, conversationOr404, type ConversationRow } from './repo.ts';

/** The account's memory switch (Personalization), on when the settings module does not run. */
async function accountUsesMemory(services: AppServices, db: Kysely<CoreTables>, userId: string): Promise<boolean> {
  if (!moduleRuns(services, 'settings')) return true;
  return (await personalizationFor(db, userId)).useMemory;
}

/** What a conversation's context is read from (a chat not created yet is its defaults, with no id). */
type ContextRow = Pick<
  ConversationRow,
  'id' | 'org_id' | 'use_memory' | 'knowledge_base_ids' | 'temporary' | 'agent_session_id' | 'agent_mode'
>;

/** Whether memory can be on in this chat at all (the module runs, the account allows it, the chat is not temporary). */
async function memoryAvailable(
  services: AppServices,
  db: Kysely<CoreTables>,
  userId: string,
  row: ContextRow,
): Promise<boolean> {
  return moduleRuns(services, 'memory') && !row.temporary && (await accountUsesMemory(services, db, userId));
}

/** The chat's agent as the menu shows it: its session, its mode, the modes the person may pick and its tools. */
async function agentOf(
  services: AppServices,
  principal: Principal,
  row: ContextRow,
): Promise<ConversationContext['agent']> {
  if (!chatAgentRuns(services)) return undefined;
  const sessionId = await openAgentSession(services, principal, row);
  // A new chat, or one whose session is in the chats container, has no project: none of the folder's tools.
  const projectless = await agentProjectless(services, principal, sessionId);
  return {
    sessionId,
    permissionMode: row.agent_mode,
    modes: agentModesFor(principal),
    tools: agentToolsFor(services, principal, projectless),
    projectless,
  };
}

export async function contextOf(
  services: AppServices,
  db: Kysely<CoreTables>,
  principal: Principal,
  row: ContextRow,
): Promise<ConversationContext> {
  const bases = moduleRuns(services, 'knowledge-bases') ? await listBases(knowledgeDb(db), row.org_id, principal) : [];
  const agent = await agentOf(services, principal, row);
  return {
    conversationId: row.id,
    useMemory: row.use_memory,
    memoryAvailable: await memoryAvailable(services, db, principal.userId, row),
    ...(agent === undefined ? {} : { agent }),
    connectors: [],
    knowledgeBases: bases.map((base) => ({
      id: base.id,
      name: base.name,
      enabled: row.knowledge_base_ids.includes(base.id),
      available: knowledgeBaseSearchable(base),
    })),
  };
}

export function contextRoutes(routes: Routes, services: AppServices): void {
  routes.add('getConversationContext', { response: conversationContextSchema }, async ({ path, ctx }) => {
    const row = await conversationOr404(chatDb(ctx.db), path.conversationId);
    return contextOf(services, ctx.db, signedIn(ctx), row);
  });

  // A chat with no conversation yet (/chat): what it would start with, so its first message can already use them; the
  // composer applies the person's choices once the conversation exists (app hunt 4, 2026-11-19).
  routes.add(
    'getNewConversationContext',
    { query: newConversationContextQuerySchema, response: newConversationContextSchema },
    async ({ query, ctx }) => {
      const principal = signedIn(ctx);
      const orgId = principal.org?.id;
      if (orgId === undefined) throw validation('Pick an organisation first.');
      const { conversationId: _none, ...defaults } = await contextOf(services, ctx.db, principal, {
        id: '',
        org_id: orgId,
        // The column's default (0004_conversation_context.sql): a new chat uses memory.
        use_memory: true,
        knowledge_base_ids: [],
        temporary: query.temporary === true,
        // 0005_conversation_agent.sql: no session until the first reply, Ask first.
        agent_session_id: null,
        agent_mode: 'ask',
      });
      return defaults;
    },
  );

  routes.add(
    'updateConversationContext',
    { body: conversationContextPatchSchema, response: conversationContextSchema },
    async ({ path, body, ctx }) => {
      const db = chatDb(ctx.db);
      const row = await conversationOr404(db, path.conversationId);
      const patch: ConversationContextPatch = body;
      if ((patch.connectorIds ?? []).length > 0) throw validation('This chat has no connectors to turn on.');
      let knowledgeBaseIds = row.knowledge_base_ids;
      if (patch.knowledgeBaseIds !== undefined) {
        const known = moduleRuns(services, 'knowledge-bases')
          ? new Set(
              (await listBases(knowledgeDb(ctx.db), row.org_id, ctx.principal ?? undefined)).map((base) => base.id),
            )
          : new Set<string>();
        if (patch.knowledgeBaseIds.some((id) => !known.has(id))) throw validation('Unknown knowledge base.');
        knowledgeBaseIds = [...new Set(patch.knowledgeBaseIds)];
      }
      const useMemory = patch.useMemory ?? row.use_memory;
      const principal = signedIn(ctx);
      const mode = patch.permissionMode ?? row.agent_mode;
      if (mode !== row.agent_mode) {
        if (!agentModesFor(principal).includes(mode)) throw forbidden(`The ${mode} mode is above your ceiling.`);
        // The running session follows at its next step, as a Code session's switch does.
        const sessionId = await openAgentSession(services, principal, row);
        if (sessionId !== null) await switchMode(services, principal, sessionId, mode);
      }
      await db
        .updateTable('chat_conversations')
        .set({ use_memory: useMemory, knowledge_base_ids: knowledgeBaseIds, agent_mode: mode })
        .where('id', '=', row.id)
        .execute();
      return contextOf(services, ctx.db, principal, {
        ...row,
        use_memory: useMemory,
        knowledge_base_ids: knowledgeBaseIds,
        agent_mode: mode,
      });
    },
  );

  /**
   * `startConversationAgent` (2026-11-30): the chat's agent session, started now as its first reply would start it (./agent.ts
   * `ensureAgentSession`: projectless, in the person's chats container), so its harness and Claude account can be
   * picked on it before anything is sent. On the system handle: the start writes through its own transaction (SQLite
   * has one connection), and the reads around it are short ones of their own.
   */
  routes.add('startConversationAgent', { db: 'system', response: conversationContextSchema }, async ({ path, ctx }) => {
    const principal = signedIn(ctx);
    const owner = ownerOf(principal);
    const row = await withTenant(services.db, owner, (db) => conversationOr404(chatDb(db), path.conversationId));
    if (row.kind !== 'assistant') throw validation('Only an assistant chat has an agent.');
    const sessionId = await ensureAgentSession(services, principal, row);
    return withTenant(services.db, owner, (db) =>
      contextOf(services, db, principal, { ...row, agent_session_id: sessionId }),
    );
  });
}

/**
 * The chat's opening sections for a reply's agent turn (./stream.ts): the deployment's system prompt, the person's
 * personalization and the chat's knowledge passages, each said for what it is; and whether the turn may use memory
 * (the session's memory then gives the person's block, the notes and the memory tools).
 */
export async function chatSections(
  services: AppServices,
  ctx: SignedInContext,
  conversation: ConversationRow,
  latest: string,
  signal: AbortSignal,
): Promise<{ readonly sections: readonly ContextSection[]; readonly memory: boolean }> {
  const { principal } = ctx;
  const orgId = principal.org?.id ?? conversation.org_id;
  const sections: ContextSection[] = [];
  const say = (label: string, text: string): void => {
    sections.push({ kind: 'instructions', label, text });
  };
  if (services.config.LLM_SYSTEM_PROMPT !== undefined) say('The assistant', services.config.LLM_SYSTEM_PROMPT);
  say(
    'This chat',
    'You are answering in an assistant chat. You are the same agent as a Code session: use your tools when the ' +
      "person's request needs them (their machines, the web, AutoHUB, and a project's files once the chat is in one). " +
      'Answer in plain conversation; the person sees every tool call and decides each prompt by their approval mode.',
  );

  const personalization = moduleRuns(services, 'settings')
    ? await ctx.tenant((db) => personalizationFor(db, principal.userId))
    : null;
  if (personalization !== null && personalization.aboutYou.trim() !== '') {
    say(
      'About the person',
      `What the person wants you to know about them (their own words):\n${personalization.aboutYou.trim()}`,
    );
  }
  if (personalization !== null && personalization.responseStyle.trim() !== '') {
    say('Response style', `How the person wants you to answer:\n${personalization.responseStyle.trim()}`);
  }

  const memory =
    conversation.use_memory &&
    !conversation.temporary &&
    moduleRuns(services, 'memory') &&
    (personalization?.useMemory ?? true);

  // The chat's knowledge passages: one helper with the one chat's sessions (../sessions/turn-context.ts).
  sections.push(
    ...(await knowledgeSections(
      services,
      (fn) => ctx.tenant(fn),
      principal,
      orgId,
      conversation.knowledge_base_ids,
      latest,
      signal,
    )),
  );
  return { sections, memory };
}
