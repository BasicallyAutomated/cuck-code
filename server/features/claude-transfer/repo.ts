/** Transfer from Claude Code's tables (./migrations) and the contract's views of them. JSON columns are text. */
import type { Kysely } from 'kysely';
import type {
  ClaudeHandoff,
  ClaudeTranscript,
  ClaudeTransfer,
  ClaudeTransferApplied,
  ClaudeTransferCounts,
  ClaudeTransferErrorCode,
  ClaudeTransferPart,
  ClaudeTransferSecretScan,
  ClaudeTransferSource,
  ClaudeTransferStatus,
  ClaudeTransferTruncation,
  ClaudeWorkflowRunState,
  CodeImportFromClaude,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type ClaudeTransferTables = {
  claude_transfers: {
    id: string;
    org_id: string | null;
    project_id: string;
    created_by: string;
    source_slug: string;
    status: ClaudeTransferStatus;
    source: string;
    exported_at: Date;
    parts: string;
    counts: string;
    secret_scan: string;
    truncated: string;
    applied: string | null;
    warnings: string;
    error_code: ClaudeTransferErrorCode | null;
    error_message: string | null;
    bundle_sha: string;
    created_at: Date;
    updated_at: Date;
  };
  claude_transfer_memories: {
    project_id: string;
    source_slug: string;
    path: string;
    content_sha: string;
    memory_id: string;
    created_at: Date;
  };
  claude_transfer_handoffs: {
    id: string;
    transfer_id: string;
    run_id: string;
    session_id: string;
    name: string | null;
    state: ClaudeWorkflowRunState;
    body: string;
  };
  claude_transfer_transcripts: {
    transfer_id: string;
    session_id: string;
    last_at: Date | null;
    body: string;
  };
  claude_transfer_knowledge: { project_id: string; knowledge_base_id: string };
  claude_transfer_knowledge_files: { project_id: string; path: string; content_sha: string; document_id: string };
  claude_transfer_sessions: { session_id: string; transfer_id: string; created_at: Date };
};

export type ClaudeTransferDb = Kysely<CoreTables & ClaudeTransferTables>;
export const claudeTransferDb = (db: Kysely<CoreTables>): ClaudeTransferDb => db.$extendTables<ClaudeTransferTables>();

export type TransferRow = ClaudeTransferTables['claude_transfers'];

// The columns hold what this module wrote (the contract's shapes), so their JSON is read back as that type.
const json = (text: string): unknown => JSON.parse(text);
const iso = (value: Date | string): string => (value instanceof Date ? value : new Date(value)).toISOString();

export function transferView(row: TransferRow): ClaudeTransfer {
  return {
    id: row.id,
    projectId: row.project_id,
    status: row.status,
    source: json(row.source) as ClaudeTransferSource,
    exportedAt: iso(row.exported_at),
    parts: json(row.parts) as Record<ClaudeTransferPart, boolean>,
    counts: json(row.counts) as ClaudeTransferCounts,
    secretScan: json(row.secret_scan) as ClaudeTransferSecretScan,
    truncated: json(row.truncated) as ClaudeTransferTruncation[],
    applied: row.applied === null ? null : (json(row.applied) as ClaudeTransferApplied),
    warnings: json(row.warnings) as string[],
    error: row.error_code === null ? null : { code: row.error_code, message: row.error_message ?? row.error_code },
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export function handoffView(row: ClaudeTransferTables['claude_transfer_handoffs']): ClaudeHandoff {
  return { ...(json(row.body) as Omit<ClaudeHandoff, 'id' | 'transferId'>), id: row.id, transferId: row.transfer_id };
}

export const transcriptView = (row: ClaudeTransferTables['claude_transfer_transcripts']): ClaudeTranscript =>
  json(row.body) as ClaudeTranscript;

/** The project's transfers, newest first (the project's own: the caller already opened it). */
export async function transfersOf(db: Kysely<CoreTables>, projectId: string): Promise<TransferRow[]> {
  return claudeTransferDb(db)
    .selectFrom('claude_transfers')
    .selectAll()
    .where('project_id', '=', projectId)
    .orderBy('updated_at', 'desc')
    .execute();
}

/** The import report's "From Claude Code" section: the project's newest applied transfer, or null. */
export async function fromClaudeOf(db: Kysely<CoreTables>, projectId: string): Promise<CodeImportFromClaude | null> {
  const row = (await transfersOf(db, projectId)).find((one) => one.applied !== null);
  if (row === undefined) return null;
  const view = transferView(row);
  return { transferId: view.id, exportedAt: view.exportedAt, counts: view.counts, applied: view.applied };
}
