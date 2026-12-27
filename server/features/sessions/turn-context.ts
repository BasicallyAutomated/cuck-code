/**
 * A session's own chat settings (one chat, step 14b: a Chat-tab chat's settings survive on the one chat; migration
 * 0030): its custom assistant (its instructions open each turn, ../assistants), its knowledge bases, its memory switch and whether it is a temporary chat.
 * A session with memory on and no knowledge base (every session until a person or the import sets them) gets nothing
 * from here: its turns are as before. A Chat-tab reply brings its own (`ChatTurnWiring`), which wins.
 *
 * The knowledge passages are one helper for both (`knowledgeSections`, also ../chat/context.ts): the passages of the
 * bases that best answer the latest message, and a note of the bases withheld (a project's index base whose project
 * keeps its information from an AI vendor). Everything reads in short tenant transactions before the turn starts.
 */
import type { ContextSection } from '@cuckcode/agent-runtime';
import type { Kysely } from 'kysely';
import type { CodeSession } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { embedQuery, knowledgeAI } from '../knowledge-bases/ai.ts';
import { renderPassages } from '../knowledge-bases/indexing.ts';
import { knowledgeDb, listBases, searchBases } from '../knowledge-bases/repo.ts';
import { aiVendorWithheld, hiddenIndexBases } from '../knowledge-bases/search/readable.ts';
import { asOwner, sessionsDb } from './store.ts';
import { assistantSections, pickedAssistant } from '../assistants/store.ts';

/** A session's chat settings as the contract says them. */
export type SessionChatSettings = Required<
  Pick<CodeSession, 'assistantId' | 'knowledgeBaseIds' | 'useMemory' | 'temporary'>
>;

/** What the turn adds: its opening sections and whether it may use memory. */
export interface SessionTurnContext {
  readonly memory: boolean;
  readonly sections: (signal: AbortSignal) => Promise<readonly ContextSection[]>;
}

/** The knowledge bases a row names (stored as JSON text, or parsed). */
export function knowledgeBaseIdsOf(stored: string | readonly string[] | null | undefined): readonly string[] {
  if (stored === null || stored === undefined) return [];
  const parsed: unknown = typeof stored === 'string' ? JSON.parse(stored) : stored;
  return Array.isArray(parsed) ? parsed.filter((one): one is string => typeof one === 'string') : [];
}

/** The session's settings (a session the person cannot see: the defaults). */
export async function sessionChatSettingsOf(db: Kysely<CoreTables>, sessionId: string): Promise<SessionChatSettings> {
  const row = await sessionsDb(db)
    .selectFrom('agent_sessions')
    .select(['assistant_id', 'knowledge_base_ids', 'use_memory', 'temporary'])
    .where('id', '=', sessionId)
    .executeTakeFirst();
  return {
    assistantId: row?.assistant_id ?? null,
    knowledgeBaseIds: knowledgeBaseIdsOf(row?.knowledge_base_ids),
    useMemory: row === undefined ? true : Boolean(row.use_memory),
    temporary: row === undefined ? false : Boolean(row.temporary),
  };
}

/** Sets what `patch` names; a knowledge base the person cannot see is refused (400), as a chat's is. */
export async function setSessionChatSettings(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  patch: {
    readonly assistantId?: string | null;
    readonly knowledgeBaseIds?: readonly string[];
    readonly useMemory?: boolean;
  },
): Promise<void> {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  let bases: readonly string[] | undefined;
  if (patch.knowledgeBaseIds !== undefined) {
    const orgId = owner.orgId;
    const known =
      moduleRuns(services, 'knowledge-bases') && orgId !== null
        ? new Set(
            (await withTenant(services.db, owner, (db) => listBases(knowledgeDb(db), orgId, principal))).map(
              (base) => base.id,
            ),
          )
        : new Set<string>();
    if (patch.knowledgeBaseIds.some((id) => !known.has(id))) throw validation('Unknown knowledge base.');
    bases = [...new Set(patch.knowledgeBaseIds)];
  }
  if (patch.assistantId === undefined && bases === undefined && patch.useMemory === undefined) return;
  await asOwner(services, owner, (db) =>
    db
      .updateTable('agent_sessions')
      .set({
        ...(patch.assistantId === undefined ? {} : { assistant_id: patch.assistantId }),
        ...(bases === undefined ? {} : { knowledge_base_ids: JSON.stringify(bases) }),
        ...(patch.useMemory === undefined ? {} : { use_memory: patch.useMemory }),
      })
      .where('id', '=', sessionId)
      .execute(),
  );
}

/** The session's context for a turn answering `latest`; null: nothing to add. */
export async function sessionTurnContext(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  latest: string,
): Promise<SessionTurnContext | null> {
  const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
  const settings = await asOwner(services, owner, (db) => sessionChatSettingsOf(db, sessionId));
  const memory = settings.useMemory && !settings.temporary;
  // The chat's custom assistant (../assistants): its instructions open the turn, and its knowledge bases are searched
  // when the chat names none of its own (the mock's rule: the chat's choice, else its assistant's).
  const assistant = await pickedAssistant(services, owner.userId, settings.assistantId);
  const bases = settings.knowledgeBaseIds.length > 0 ? settings.knowledgeBaseIds : (assistant?.knowledgeBaseIds ?? []);
  const opening = assistantSections(assistant);
  if (memory && bases.length === 0 && opening.length === 0) return null;
  const orgId = owner.orgId;
  return {
    memory,
    sections: async (signal) => [
      ...opening,
      ...(orgId === null
        ? []
        : await knowledgeSections(
            services,
            (fn) => withTenant(services.db, owner, fn),
            principal,
            orgId,
            bases,
            latest,
            signal,
          )),
    ],
  };
}

export type Tenant = <T>(fn: (trx: Kysely<CoreTables>) => Promise<T>) => Promise<T>;

/** The sections of `baseIds` for `latest` (none without the module, the bases or the words). */
export async function knowledgeSections(
  services: AppServices,
  tenant: Tenant,
  principal: Principal,
  orgId: string,
  baseIds: readonly string[],
  latest: string,
  signal: AbortSignal,
): Promise<readonly ContextSection[]> {
  if (baseIds.length === 0 || !moduleRuns(services, 'knowledge-bases') || latest.trim() === '') return [];
  const sections: ContextSection[] = [];
  // A project's index base answers to its project: one the person cannot see is skipped, and one whose project keeps
  // its information from an AI vendor is withheld (the reply's model is chosen after this context is built).
  const { readable, withheld } = await tenant(async (db) => {
    const hidden = await hiddenIndexBases(db, principal, orgId, baseIds);
    const visible = baseIds.filter((id) => !hidden.has(id));
    const refused = await aiVendorWithheld(db, orgId, visible);
    const names =
      refused.size === 0
        ? new Map<string, string>()
        : new Map((await listBases(knowledgeDb(db), orgId)).map((base) => [base.id, base.name] as const));
    return {
      readable: visible.filter((id) => !refused.has(id)),
      withheld: [...refused].map(([id, why]) => `${names.get(id) ?? 'a knowledge base'}: ${why}`),
    };
  });
  if (withheld.length > 0)
    sections.push({
      kind: 'instructions',
      label: 'Knowledge bases withheld',
      text: `These knowledge bases were not searched for this chat:\n${withheld.join('\n')}`,
    });
  // The embedder the project index picks (../knowledge-bases/ai.ts), so the query is compared with vectors it made;
  // only vectors of its model are compared.
  const ai = await knowledgeAI(services, { orgId, projectId: null, userId: principal.userId });
  const vector = readable.length === 0 ? null : await embedQuery(ai.embedder, latest, signal);
  const query = vector === null || ai.embedder === null ? null : { values: vector, model: ai.embedder.model };
  const passages =
    readable.length === 0 ? [] : await tenant((db) => searchBases(knowledgeDb(db), orgId, readable, latest, query));
  const text = renderPassages(passages);
  if (text !== '') sections.push({ kind: 'instructions', label: 'Knowledge bases', text });
  return sections;
}
