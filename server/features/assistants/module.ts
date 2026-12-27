/**
 * Custom assistants (src/api/contract/agents.ts › Assistant; issue engine-documents-assistants): the Agents tab's
 * Assistants manage them (`agents.assistants`), a chat picks one (`chat.assistantPicker`; `CodeSession.assistantId`),
 * and a chat's turn applies its instructions and knowledge bases (../sessions/turn-context.ts). Each is its owner's:
 * anyone else's answers `not_found`. A knowledge base the person does not have is refused, as a chat's is.
 *
 * `toolIds` are kept as set and not applied: the engine's agent has its own tools (the template's tool registry,
 * `agents.tools`, is not served). `modelId` is the model a chat started with the assistant answers on, when its start
 * names none (../sessions/projectless.ts).
 *
 *   ./store.ts   the table, its view, the owner's reads
 */
import { randomUUID } from 'node:crypto';
import type { Kysely } from 'kysely';
import {
  assistantInputSchema,
  assistantListSchema,
  assistantPatchSchema,
  assistantSchema,
  deletedRecordSchema,
} from '../../../src/api/worker/http/agents.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { transaction } from '../../core/db/tenancy.ts';
import { validation } from '../../core/errors.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { moduleRuns } from '../../core/running-modules.ts';
import { knowledgeDb, listBases } from '../knowledge-bases/repo.ts';
import { assistantOr404, assistantsDb, assistantView, idsOf } from './store.ts';

function ownerOf(ctx: HandlerContext): { principal: Principal; userId: string; orgId: string } {
  const principal = signedIn(ctx);
  const orgId = principal.org?.id;
  if (orgId === undefined) throw validation('Pick an organisation first.');
  return { principal, userId: principal.userId, orgId };
}

/** `ids` without repeats; a knowledge base the person does not have is refused (400). */
async function knownBases(
  services: AppServices,
  db: Kysely<CoreTables>,
  principal: Principal,
  orgId: string,
  ids: readonly string[],
): Promise<readonly string[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return unique;
  const known = moduleRuns(services, 'knowledge-bases')
    ? new Set((await listBases(knowledgeDb(db), orgId, principal)).map((base) => base.id))
    : new Set<string>();
  if (unique.some((id) => !known.has(id))) throw validation('Unknown knowledge base.');
  return unique;
}

export const assistantsModule = defineModule({
  id: 'assistants',
  migrations: new URL('./migrations/', import.meta.url),

  routes(routes, services) {
    routes.add('listAssistants', { response: assistantListSchema }, async ({ ctx }) => {
      const { userId } = ownerOf(ctx);
      const rows = await assistantsDb(ctx.db)
        .selectFrom('assistants')
        .selectAll()
        .where('owner_id', '=', userId)
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return { assistants: rows.map(assistantView) };
    });

    routes.add('createAssistant', { body: assistantInputSchema, response: assistantSchema }, async ({ body, ctx }) => {
      const { principal, userId, orgId } = ownerOf(ctx);
      const bases = await knownBases(services, ctx.db, principal, orgId, body.knowledgeBaseIds);
      const now = services.now();
      const row = {
        id: randomUUID(),
        org_id: orgId,
        owner_id: userId,
        name: body.name,
        description: body.description,
        instructions: body.instructions,
        model_id: body.modelId,
        tool_ids: JSON.stringify([...new Set(body.toolIds)]),
        knowledge_base_ids: JSON.stringify(bases),
        created_at: now,
        updated_at: now,
      };
      await assistantsDb(ctx.db).insertInto('assistants').values(row).execute();
      return assistantView(row);
    });

    routes.add(
      'updateAssistant',
      { body: assistantPatchSchema, response: assistantSchema },
      async ({ path, body, ctx }) => {
        const { principal, userId, orgId } = ownerOf(ctx);
        const bases =
          body.knowledgeBaseIds === undefined
            ? undefined
            : await knownBases(services, ctx.db, principal, orgId, body.knowledgeBaseIds);
        return transaction(assistantsDb(ctx.db), async (db) => {
          const current = await assistantOr404(db, userId, path.assistantId);
          const next = {
            ...current,
            ...(body.name === undefined ? {} : { name: body.name }),
            ...(body.description === undefined ? {} : { description: body.description }),
            ...(body.instructions === undefined ? {} : { instructions: body.instructions }),
            ...(body.modelId === undefined ? {} : { model_id: body.modelId }),
            tool_ids: JSON.stringify(body.toolIds === undefined ? idsOf(current.tool_ids) : [...new Set(body.toolIds)]),
            knowledge_base_ids: JSON.stringify(bases ?? idsOf(current.knowledge_base_ids)),
            updated_at: services.now(),
          };
          const { id: _id, org_id: _org, owner_id: _owner, created_at: _created, ...changes } = next;
          await db.updateTable('assistants').set(changes).where('id', '=', current.id).execute();
          return assistantView(next);
        });
      },
    );

    routes.add('deleteAssistant', { response: deletedRecordSchema }, async ({ path, ctx }) => {
      const { userId } = ownerOf(ctx);
      return transaction(assistantsDb(ctx.db), async (db) => {
        const current = await assistantOr404(db, userId, path.assistantId);
        // A chat that picked it answers as the default from its next message (../sessions/turn-context.ts).
        await db.deleteFrom('assistants').where('id', '=', current.id).execute();
        return { id: current.id };
      });
    });
  },
});
