/**
 * Transfer from Claude Code (src/api/contract/claude-transfer.ts; the recipe docs/recipes/transfer-from-claude-code.md):
 * a bundle `cuck transfer` exported from Claude Code's own state, applied to a project with no AI, and the session
 * that takes over from it.
 *
 *   ./bundle.ts     the bundle's checks (schema, checksums, safe paths, bounds) before anything is written
 *   ./mapping.ts    what each part becomes (pure)
 *   ./apply.ts      writing it: memory notes, rules, plan + ledger, handoffs, transcripts; idempotent by source path
 *   ./knowledge.ts  the repo's docs and source as passages in the project's knowledge base
 *   ./takeover.ts   "Continue from Claude Code": the deterministic opening context, and the sessions' provider
 *
 * The bundle arrives as a finished upload (the app's chunked uploads); `applyClaudeTransferFile` takes a zip on this
 * machine's disk instead (local mode and the CLI's `--server local`). Removing it: delete this folder, its line in
 * server/features/index.ts and the provider call in server/features/sessions/wiring.ts.
 */
import { sql } from 'kysely';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  claudeHandoffListSchema,
  claudeHistorySchema,
  claudeTransferListSchema,
  claudeTransferSchema,
  continueFromClaudeResultSchema,
  importClaudeTransferRequestSchema,
} from '../../../src/api/worker/http/claude-transfer.ts';
import type { ClaudeTransfer } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { notFound, validation } from '../../core/errors.ts';
import { signedIn } from '../../core/http/routes.ts';
import { isUuid } from '../../core/ids.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { openForCode } from '../code/workspace.ts';
import { uploadsDb } from '../uploads/repo.ts';
import { applyClaudeTransfer, transferOf, type ApplyOptions } from './apply.ts';
import { readBundle, TransferRefusal } from './bundle.ts';
import { clearBaseWords } from '../knowledge-bases/index/write.ts';
import { knowledgeDb } from '../knowledge-bases/repo.ts';
import { claudeTransferDb, handoffView, transcriptView, transferView, transfersOf } from './repo.ts';
import { continueFromClaude } from './takeover.ts';

/**
 * A deleted coding project's "<name> (code)" knowledge base goes with it (`releaseProject`,
 * ../code/projects-delete.ts): the link row cascades away with the project, so nothing else would ever reach the base
 * again and a re-import shows the name twice. A base someone also linked to another project stays.
 */
export async function releaseTransferKnowledge(projectId: string, services: AppServices): Promise<null> {
  const linked = await claudeTransferDb(services.db)
    .selectFrom('claude_transfer_knowledge')
    .select('knowledge_base_id')
    .where('project_id', '=', projectId)
    .executeTakeFirst();
  if (linked === undefined) return null;
  const elsewhere = await sql<{ n: unknown }>`select count(*) as n from knowledge_base_projects
    where knowledge_base_id = ${linked.knowledge_base_id} and project_id <> ${projectId}`.execute(services.db);
  if (Number(elsewhere.rows[0]?.n ?? 0) > 0) return null;
  // the project index's FTS rows are contentless: they go first (../knowledge-bases/index/write.ts)
  await clearBaseWords(knowledgeDb(services.db), linked.knowledge_base_id);
  await sql`delete from knowledge_bases where id = ${linked.knowledge_base_id}`.execute(services.db);
  return null;
}

/** Checks and applies the bundle zip at `zipPath` (a refused bundle is a `validation` error saying why). */
export async function applyClaudeTransferFile(
  services: AppServices,
  principal: Principal,
  projectId: string,
  zipPath: string,
  options: ApplyOptions = {},
): Promise<ClaudeTransfer> {
  const scratch = await mkdtemp(path.join(tmpdir(), 'claude-transfer-'));
  try {
    const unpacked = path.join(scratch, 'bundle');
    await mkdir(unpacked, { mode: 0o700 });
    const bundle = await readBundle(zipPath, unpacked).catch((error: unknown) => {
      if (error instanceof TransferRefusal)
        throw validation(`The bundle was refused (${error.code}): ${error.message}`);
      throw error;
    });
    return await applyClaudeTransfer(services, principal, projectId, bundle, options);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** The person's own finished upload, streamed to `target`. */
async function downloadUpload(services: AppServices, principal: Principal, uploadId: string, target: string) {
  if (!isUuid(uploadId)) throw notFound('The upload');
  const row = await uploadsDb(services.db)
    .selectFrom('attachments')
    .select(['storage_key', 'status', 'user_id', 'org_id'])
    .where('id', '=', uploadId)
    .executeTakeFirst();
  if (row?.status !== 'complete' || row.user_id !== principal.userId || row.org_id !== principal.org?.id) {
    throw notFound('The upload');
  }
  await pipeline(await services.storage.get(row.storage_key), createWriteStream(target, { flags: 'wx', mode: 0o600 }));
}

/** The project, if the person may read it: reads only (its folder's lookup touches the disk, so no transaction). */
async function readable(services: AppServices, principal: Principal, projectId: string) {
  return openForCode(services.db, services, principal, projectId, 'read');
}

async function ownTransfer(services: AppServices, principal: Principal, projectId: string, transferId: string) {
  const project = await readable(services, principal, projectId);
  if (!isUuid(transferId)) throw notFound('The transfer');
  return transferOf(services.db, project.id, transferId);
}

export const claudeTransferModule = defineModule({
  id: 'claude-transfer',
  migrations: new URL('./migrations/', import.meta.url),
  hooks: { releaseProject: releaseTransferKnowledge },
  routes(routes, services) {
    routes.add(
      'importClaudeTransfer',
      { db: 'system', body: importClaudeTransferRequestSchema, response: claudeTransferSchema },
      async ({ path: params, body, ctx }) => {
        const principal = signedIn(ctx);
        await readable(services, principal, params.projectId);
        const scratch = await mkdtemp(path.join(tmpdir(), 'claude-transfer-upload-'));
        try {
          const zip = path.join(scratch, 'bundle.zip');
          await downloadUpload(services, principal, body.uploadId, zip);
          return await applyClaudeTransferFile(services, principal, params.projectId, zip, {
            ...(body.parts === undefined ? {} : { parts: body.parts }),
            ...(body.indexKnowledge === undefined ? {} : { indexKnowledge: body.indexKnowledge }),
            ...(body.analysis === undefined ? {} : { analysis: body.analysis }),
          });
        } finally {
          await rm(scratch, { recursive: true, force: true });
        }
      },
    );
    routes.add(
      'listClaudeTransfers',
      { db: 'system', response: claudeTransferListSchema },
      async ({ path: params, ctx }) => {
        const project = await readable(services, signedIn(ctx), params.projectId);
        return { transfers: (await transfersOf(services.db, project.id)).map(transferView) };
      },
    );
    routes.add('getClaudeTransfer', { db: 'system', response: claudeTransferSchema }, async ({ path: params, ctx }) =>
      transferView(await ownTransfer(services, signedIn(ctx), params.projectId, params.transferId)),
    );
    routes.add(
      'listClaudeHandoffs',
      { db: 'system', response: claudeHandoffListSchema },
      async ({ path: params, ctx }) => {
        const row = await ownTransfer(services, signedIn(ctx), params.projectId, params.transferId);
        const rows = await claudeTransferDb(services.db)
          .selectFrom('claude_transfer_handoffs')
          .selectAll()
          .where('transfer_id', '=', row.id)
          .orderBy('run_id')
          .execute();
        return { handoffs: rows.map(handoffView) };
      },
    );
    routes.add('listClaudeHistory', { db: 'system', response: claudeHistorySchema }, async ({ path: params, ctx }) => {
      const row = await ownTransfer(services, signedIn(ctx), params.projectId, params.transferId);
      const rows = await claudeTransferDb(services.db)
        .selectFrom('claude_transfer_transcripts')
        .selectAll()
        .where('transfer_id', '=', row.id)
        .orderBy('last_at', 'desc')
        .execute();
      return { transcripts: rows.map(transcriptView) };
    });
    routes.add(
      'continueFromClaude',
      { db: 'system', response: continueFromClaudeResultSchema },
      async ({ path: params, ctx }) => continueFromClaude(services, signedIn(ctx), params.projectId, params.transferId),
    );
  },
});
