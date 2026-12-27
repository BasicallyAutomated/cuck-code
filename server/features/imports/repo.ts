/** Legacy project import's tables (./migrations) and the job's view (CodeImportJob). */
import type { Generated, Kysely, UpdateObject } from 'kysely';
import type {
  CodeImportAnalysis,
  CodeImportBudget,
  CodeImportErrorCode,
  CodeImportHarnessResult,
  CodeImportHistory,
  CodeImportInventory,
  CodeImportItem,
  CodeImportItemError,
  CodeImportJob,
  CodeImportPhase,
  CodeImportSecretFinding,
  CodeImportSource,
  CodeImportStatus,
  CodeProjectScope,
  GovernanceBlockInput,
  LicenceClass,
} from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { CodeProjectTables } from '../code/projects-repo.ts';
import type { AnalysisOutputs } from './analysis/types.ts';
import type { StoredReport } from './report/types.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type ImportTables = {
  code_imports: {
    id: Generated<string>;
    created_by: string;
    org_id: string | null;
    status: CodeImportStatus;
    budget: CodeImportBudget;
    created_at: Date;
    updated_at: Date;
    started_at: Date | null;
    finished_at: Date | null;
  };
  code_import_items: {
    id: Generated<string>;
    import_id: string;
    position: number;
    name: string;
    scope: CodeProjectScope;
    source: CodeImportSource;
    source_label: string;
    project_id: string | null;
    phase: CodeImportPhase;
    files_done: Generated<string | number>;
    files_total: string | number | null;
    bytes_done: Generated<string | number>;
    bytes_total: string | number | null;
    ignored: Generated<number>;
    history: CodeImportHistory | null;
    history_note: string | null;
    error_code: CodeImportErrorCode | null;
    error_message: string | null;
    inventory: CodeImportInventory | null;
    secrets: readonly CodeImportSecretFinding[] | null;
    analysis: CodeImportAnalysis | null;
    analysis_outputs: AnalysisOutputs | null;
    report: StoredReport | null;
    reimport_of: string | null;
    heartbeat_at: Date | null;
    attempts: Generated<number>;
    blocks: readonly GovernanceBlockInput[] | null;
    blocks_saved_at: Date | null;
    harness: CodeImportHarnessResult | null;
    blocked_licences: readonly LicenceClass[] | null;
  };
  code_import_memories: {
    project_id: string;
    proposal_id: string;
    import_id: string;
    memory_id: string;
    created_at: Generated<Date>;
  };
};

/** One update of an item (values, or an expression such as a jsonb cast). */
export type ItemUpdate = UpdateObject<ImportTables, 'code_import_items'>;

export type ImportsDb = Kysely<CoreTables & CodeProjectTables & ImportTables>;
export const importsDb = (db: Kysely<CoreTables>): ImportsDb =>
  db.$extendTables<CodeProjectTables>().$extendTables<ImportTables>();

export interface ImportRow {
  readonly id: string;
  readonly created_by: string;
  readonly org_id: string | null;
  readonly status: CodeImportStatus;
  readonly budget: CodeImportBudget;
  readonly created_at: Date;
  readonly updated_at: Date;
  readonly started_at: Date | null;
  readonly finished_at: Date | null;
}

export interface ItemRow {
  readonly id: string;
  readonly import_id: string;
  readonly position: number;
  readonly name: string;
  readonly scope: CodeProjectScope;
  readonly source: CodeImportSource;
  readonly source_label: string;
  readonly project_id: string | null;
  readonly phase: CodeImportPhase;
  readonly files_done: string | number;
  readonly files_total: string | number | null;
  readonly bytes_done: string | number;
  readonly bytes_total: string | number | null;
  readonly ignored: number;
  readonly history: CodeImportHistory | null;
  readonly history_note: string | null;
  readonly error_code: CodeImportErrorCode | null;
  readonly error_message: string | null;
  readonly inventory: CodeImportInventory | null;
  readonly secrets: readonly CodeImportSecretFinding[] | null;
  readonly analysis: CodeImportAnalysis | null;
  readonly analysis_outputs: AnalysisOutputs | null;
  readonly report: StoredReport | null;
  readonly reimport_of: string | null;
  readonly heartbeat_at: Date | null;
  readonly attempts: number;
  readonly blocks: readonly GovernanceBlockInput[] | null;
  readonly blocks_saved_at: Date | null;
  /** A `harness` source's result (migration 0005); absent on a row read before it. */
  readonly harness?: CodeImportHarnessResult | null;
  /** The licence classes that alone refused it (migration 0006): it may be imported anyway; absent on older rows. */
  readonly blocked_licences?: readonly LicenceClass[] | null;
}

const iso = (value: Date | string): string => new Date(value).toISOString();
const num = (value: string | number | null): number | null => (value === null ? null : Number(value));

/** JSON columns come back parsed on the old hosted database and as text on SQLite. */
export function parsed<T>(value: T | string): T {
  return typeof value === 'string' ? (JSON.parse(value) as T) : value;
}

/** The item's refusal; a licence-only block names its classes (the "import anyway" offer). */
function errorView(row: ItemRow): CodeImportItemError | null {
  if (row.error_code === null) return null;
  const licences =
    row.blocked_licences === undefined || row.blocked_licences === null ? [] : parsed(row.blocked_licences);
  return {
    code: row.error_code,
    message: row.error_message ?? 'The import failed.',
    ...(row.error_code === 'safety_blocked' && licences.length > 0 ? { licences } : {}),
  };
}

export function itemView(row: ItemRow): CodeImportItem {
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    sourceKind: parsed(row.source).kind,
    sourceLabel: row.source_label,
    projectId: row.project_id,
    phase: row.phase,
    filesDone: Number(row.files_done),
    filesTotal: num(row.files_total),
    bytesDone: Number(row.bytes_done),
    bytesTotal: num(row.bytes_total),
    ignored: row.ignored,
    history: row.history,
    historyNote: row.history_note,
    error: errorView(row),
    inventory: row.inventory === null ? null : parsed(row.inventory),
    secrets: row.secrets === null ? null : parsed(row.secrets),
    analysis: row.analysis === null ? null : parsed(row.analysis),
    reimportOf: row.reimport_of,
    ...(row.blocks === null ? {} : { blocks: parsed(row.blocks) }),
    ...(row.harness === undefined || row.harness === null ? {} : { harness: parsed(row.harness) }),
  };
}

export function jobView(row: ImportRow, items: readonly ItemRow[]): CodeImportJob {
  return {
    id: row.id,
    status: row.status,
    budget: parsed(row.budget),
    items: [...items].sort((a, b) => a.position - b.position).map(itemView),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    finishedAt: row.finished_at === null ? null : iso(row.finished_at),
  };
}
