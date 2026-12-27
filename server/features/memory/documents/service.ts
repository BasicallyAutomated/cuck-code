/**
 * Project memory documents (A2b.2): a project's brief, plan, decision log and "where I left off" handoff. Every write
 * is a new version (the agent's at milestones and session end, a person's edit in the Code tab); old ones stay.
 *
 * Who reaches which project's documents is the MEMORY VISIBILITY FILTER, the same one project-anchored notes use
 * (`scopeVisibility` from @cuckcode/memory over the caller's project anchors): it is compiled once per caller and
 * applied in every query's WHERE, the list, the recall and the counts alike, so a project the caller cannot see is
 * absent everywhere, never a row that is fetched and then hidden. Writing needs `canWrite` on the project anchor
 * (never while impersonating).
 */
import { randomUUID } from 'node:crypto';
import { sql, type Expression, type ExpressionBuilder, type SqlBool } from 'kysely';
import { scopeOf, scopeVisibility, type MemoryCaller } from '@cuckcode/memory';
import {
  PROJECT_DOCUMENT_KINDS,
  type ProjectDocumentKind,
  type ProjectDocumentVersion,
  type ProjectDocumentVersionInfo,
} from '../../../../src/api/contract/index.ts';

import type { FileStateEntry } from '@cuckcode/agent-runtime/quality';
import { conflict, forbidden, notFound, validation } from '../../../core/errors.ts';
import { ledgerOf } from '../../acceptance/file-state.ts';
import { acceptanceDb } from '../../acceptance/repo.ts';
import { fileStateText } from '@cuckcode/agent-runtime';
import { execPlanOn, handoffRefusal } from './exec-plan.ts';
import type { DocumentsDb, DocumentTables } from './repo.ts';

/** What a caller's filter compiles to: every project, or exactly these. */
export interface DocumentScope {
  readonly all: boolean;
  readonly projectIds: readonly string[];
}

export async function documentScope(caller: MemoryCaller): Promise<DocumentScope> {
  const scope = scopeOf(await scopeVisibility.filterFor(caller));
  return {
    all: scope.admin,
    projectIds: scope.anchors.filter((anchor) => anchor.kind === 'project').map((anchor) => anchor.id),
  };
}

/** The rule as a predicate (the SQL below must agree; the unit test holds them equal). */
export function documentVisible(scope: DocumentScope, projectId: string): boolean {
  return scope.all || scope.projectIds.includes(projectId);
}

type Eb = ExpressionBuilder<DocumentTables, 'project_documents'>;

/** The rule as SQL over `project_documents`. */
export function visibleWhere(scope: DocumentScope): (eb: Eb) => Expression<SqlBool> {
  return (eb) =>
    scope.all
      ? sql<SqlBool>`true`
      : scope.projectIds.length === 0
        ? sql<SqlBool>`false`
        : eb('project_documents.project_id', 'in', scope.projectIds);
}

/**
 * A read that may fail (a table of a module this build leaves out) without failing the request: inside the request's
 * transaction it runs under a savepoint, so a failed query never aborts the transaction the write that follows needs.
 */
async function guardedRead<T>(db: DocumentsDb, work: (db: DocumentsDb) => Promise<T>, fallback: T): Promise<T> {
  if (!db.isTransaction) return work(db).catch(() => fallback);
  const name = `cc_read_${randomUUID().replace(/-/g, '')}`;
  await sql.raw(`savepoint ${name}`).execute(db);
  try {
    const value = await work(db);
    await sql.raw(`release savepoint ${name}`).execute(db);
    return value;
  } catch {
    await sql
      .raw(`rollback to savepoint ${name}`)
      .execute(db)
      .catch(() => undefined);
    return fallback;
  }
}

/** The rules a mutant breaks (verify-file-state.test.ts): production always carries the ledger. */
export const HANDOFF_RULES = { ledgerInHandoff: true };

export const LEDGER_HEADING = '### Files (the file-state ledger)';

/** The body without its ledger section (an earlier session's, copied in, or one typed by the agent). */
export function withoutLedger(body: string): string {
  const at = body.indexOf(LEDGER_HEADING);
  if (at === -1) return body;
  const rest = body.slice(at + LEDGER_HEADING.length);
  const next = /\n#{1,6}\s/.exec(rest);
  return `${body.slice(0, at).trimEnd()}${next === null ? '' : `\n\n${rest.slice(next.index + 1)}`}`;
}

/**
 * A handoff with THIS session's file-state ledger at its end: any ledger section already in the body (a handoff
 * started from the last one) is replaced, never kept in place of the current session's.
 */
export function withLedger(body: string, ledger: readonly FileStateEntry[]): string {
  if (!HANDOFF_RULES.ledgerInHandoff) return body;
  const text = fileStateText(ledger, { heading: LEDGER_HEADING });
  if (text === null) return body;
  const own = withoutLedger(body);
  const out = `${own.trimEnd()}\n\n${text}`;
  // A document holds at most 64,000 characters (the contract): a body that full keeps its own words.
  return out.length > 63_000 ? body : out;
}

export interface DocumentAuthor {
  readonly kind: 'agent' | 'person';
  readonly id: string | null;
  readonly sessionId: string | null;
}

export interface RecalledDocument {
  readonly projectId: string;
  readonly kind: ProjectDocumentKind;
  readonly version: number;
  readonly body: string;
}

export interface Recall {
  readonly documents: readonly RecalledDocument[];
  /** How many documents of each kind the caller reaches (under the same filter). */
  readonly counts: Readonly<Record<ProjectDocumentKind, number>>;
}

type VersionRow = DocumentTables['project_document_versions'];
const infoOf = (row: VersionRow): ProjectDocumentVersionInfo => ({
  version: row.version,
  authorKind: row.author_kind,
  authorId: row.author_id,
  sessionId: row.session_id,
  createdAt: row.created_at.toISOString(),
});
const versionOf = (row: VersionRow): ProjectDocumentVersion => ({ ...infoOf(row), body: row.body });

export class ProjectDocumentsService {
  readonly #db: DocumentsDb;
  readonly #orgId: string;
  readonly #now: () => Date;
  readonly #scopeOf: (caller: MemoryCaller) => Promise<DocumentScope>;

  /** `scopeOf` is the memory visibility filter (`documentScope`); only the proofs' mutants pass another. */
  constructor(
    db: DocumentsDb,
    orgId: string,
    now: () => Date,
    scopeOf: (caller: MemoryCaller) => Promise<DocumentScope> = documentScope,
  ) {
    this.#db = db;
    this.#orgId = orgId;
    this.#now = now;
    this.#scopeOf = scopeOf;
  }

  #documents(scope: DocumentScope) {
    return this.#db
      .selectFrom('project_documents')
      .where('project_documents.org_id', '=', this.#orgId)
      .where(visibleWhere(scope));
  }

  /** Throws `not_found` for a project the caller cannot see (never "forbidden": that would say it exists). */
  async #visible(caller: MemoryCaller, projectId: string): Promise<DocumentScope> {
    const scope = await this.#scopeOf(caller);
    if (!documentVisible(scope, projectId)) throw notFound('The project');
    return scope;
  }

  /**
   * The session's file-state ledger (round two, A5.46: server/features/acceptance/file-state.ts), for the handoff;
   * empty when nothing was recorded (the switch `fileStateLedger` off) or the table cannot be read.
   */
  async fileLedger(sessionId: string, projectId: string | null = null): Promise<readonly FileStateEntry[]> {
    return guardedRead(this.#db, (db) => ledgerOf(acceptanceDb(db), this.#orgId, sessionId, projectId), []);
  }

  /** Whether the project keeps ExecPlan sections (round two's switch `execPlan`: ./exec-plan.ts). */
  async execPlan(projectId: string): Promise<boolean> {
    return guardedRead(this.#db, (db) => execPlanOn(db, this.#orgId, projectId), false);
  }

  async canWrite(caller: MemoryCaller, projectId: string): Promise<boolean> {
    return scopeVisibility.canWrite(caller, { kind: 'project', id: projectId }, null);
  }

  /** The current version of each kind, in PROJECT_DOCUMENT_KINDS order (null: not written). */
  async current(
    caller: MemoryCaller,
    projectId: string,
  ): Promise<readonly { readonly kind: ProjectDocumentKind; readonly current: ProjectDocumentVersion | null }[]> {
    const scope = await this.#visible(caller, projectId);
    const rows = await this.#documents(scope)
      .innerJoin('project_document_versions as v', (join) =>
        join
          .onRef('v.document_id', '=', 'project_documents.id')
          .onRef('v.version', '=', 'project_documents.current_version'),
      )
      .where('project_documents.project_id', '=', projectId)
      .select(['project_documents.kind', 'v.version', 'v.body', 'v.author_kind', 'v.author_id', 'v.session_id'])
      .select(['v.created_at', 'v.document_id', 'v.org_id'])
      .execute();
    return PROJECT_DOCUMENT_KINDS.map((kind) => {
      const row = rows.find((candidate) => candidate.kind === kind);
      return { kind, current: row === undefined ? null : versionOf(row) };
    });
  }

  async versions(caller: MemoryCaller, projectId: string, kind: ProjectDocumentKind) {
    const scope = await this.#visible(caller, projectId);
    const rows = await this.#documents(scope)
      .innerJoin('project_document_versions as v', 'v.document_id', 'project_documents.id')
      .where('project_documents.project_id', '=', projectId)
      .where('project_documents.kind', '=', kind)
      .selectAll('v')
      .orderBy('v.version', 'desc')
      .execute();
    return { current: rows[0] === undefined ? null : versionOf(rows[0]), versions: rows.map(infoOf) };
  }

  async version(caller: MemoryCaller, projectId: string, kind: ProjectDocumentKind, version: number) {
    const found = (await this.versions(caller, projectId, kind)).versions.some((v) => v.version === version);
    if (!found) throw notFound('That version');
    const row = await this.#db
      .selectFrom('project_document_versions as v')
      .innerJoin('project_documents as d', 'd.id', 'v.document_id')
      .selectAll('v')
      .where('d.org_id', '=', this.#orgId)
      .where('d.project_id', '=', projectId)
      .where('d.kind', '=', kind)
      .where('v.version', '=', version)
      .executeTakeFirstOrThrow();
    return versionOf(row);
  }

  /**
   * A new version. `baseVersion` (a person's edit) must be the current one, else `conflict`; the agent's writes
   * pass none and always append. An unchanged body writes nothing and answers the current version.
   */
  async write(
    caller: MemoryCaller,
    input: {
      readonly projectId: string;
      readonly kind: ProjectDocumentKind;
      readonly body: string;
      readonly author: DocumentAuthor;
      readonly baseVersion?: number | null;
    },
  ): Promise<ProjectDocumentVersion> {
    await this.#visible(caller, input.projectId);
    if (!(await this.canWrite(caller, input.projectId))) throw forbidden('You cannot change this project’s documents.');
    // Round two's ExecPlan (A5.46): while it is on, an agent's handoff must say where the work stands.
    if (input.kind === 'handoff' && input.author.kind === 'agent' && (await this.execPlan(input.projectId))) {
      const refused = handoffRefusal(input.body);
      if (refused !== null) throw validation(refused);
    }
    // Round two (A5.46): every agent's handoff carries its session's file-state ledger (kept outside summaries).
    const body =
      input.kind === 'handoff' && input.author.kind === 'agent' && input.author.sessionId !== null
        ? withLedger(input.body, await this.fileLedger(input.author.sessionId, input.projectId))
        : input.body;
    const now = this.#now();
    // A request's handle is already its tenant transaction: run in it, else open one.
    const inTransaction = <T>(work: (tx: DocumentsDb) => Promise<T>): Promise<T> =>
      this.#db.isTransaction ? work(this.#db) : this.#db.transaction().execute(work);
    return inTransaction(async (tx) => {
      const doc = await tx
        .selectFrom('project_documents')
        .selectAll()
        .where('org_id', '=', this.#orgId)
        .where('project_id', '=', input.projectId)
        .where('kind', '=', input.kind)
        // SQLite has one writer and no row locks: the transaction itself holds the document.
        .executeTakeFirst();
      const current = doc?.current_version ?? null;
      if (input.baseVersion !== undefined && input.baseVersion !== current) {
        throw conflict(`The ${input.kind} is at version ${String(current ?? 0)} now: reload it and edit that.`);
      }
      if (doc !== undefined) {
        const last = await tx
          .selectFrom('project_document_versions')
          .selectAll()
          .where('document_id', '=', doc.id)
          .where('version', '=', doc.current_version)
          .executeTakeFirstOrThrow();
        if (last.body === body) return versionOf(last);
      }
      const id = doc?.id ?? randomUUID();
      const version = (current ?? 0) + 1;
      if (doc === undefined) {
        await tx
          .insertInto('project_documents')
          .values({
            id,
            org_id: this.#orgId,
            project_id: input.projectId,
            kind: input.kind,
            current_version: version,
            updated_at: now,
          })
          .execute();
      } else {
        await tx
          .updateTable('project_documents')
          .set({ current_version: version, updated_at: now })
          .where('id', '=', id)
          .execute();
      }
      const row: VersionRow = {
        document_id: id,
        org_id: this.#orgId,
        version,
        body,
        author_kind: input.author.kind,
        author_id: input.author.id,
        session_id: input.author.sessionId,
        created_at: now,
      };
      await tx.insertInto('project_document_versions').values(row).execute();
      return versionOf(row);
    });
  }

  /**
   * Recall for a context: the current text of the documents the caller reaches (optionally one project, some kinds,
   * a text match), and the counts under the same filter. A hidden project's documents are in neither.
   */
  async recall(
    caller: MemoryCaller,
    query: {
      readonly projectId?: string;
      readonly kinds?: readonly ProjectDocumentKind[];
      readonly text?: string;
      readonly limit?: number;
    } = {},
  ): Promise<Recall> {
    const scope = await this.#scopeOf(caller);
    let base = this.#documents(scope).innerJoin('project_document_versions as v', (join) =>
      join
        .onRef('v.document_id', '=', 'project_documents.id')
        .onRef('v.version', '=', 'project_documents.current_version'),
    );
    if (query.projectId !== undefined) base = base.where('project_documents.project_id', '=', query.projectId);
    if (query.kinds !== undefined && query.kinds.length > 0)
      base = base.where('project_documents.kind', 'in', query.kinds);
    if (query.text !== undefined && query.text.trim() !== '') {
      const pattern = `%${query.text.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      // SQLite's LIKE ignores ASCII case, with the escape character named.
      base = base.where(sql<SqlBool>`v.body like ${pattern} escape '\\'`);
    }
    const rows = await base
      .select(['project_documents.project_id', 'project_documents.kind', 'v.version', 'v.body'])
      .orderBy('project_documents.updated_at', 'desc')
      .limit(query.limit ?? 20)
      .execute();
    const counted = await base
      .select(['project_documents.kind', (eb) => eb.fn.countAll<string | number>().as('n')])
      .groupBy('project_documents.kind')
      .execute();
    const counts = Object.fromEntries(
      PROJECT_DOCUMENT_KINDS.map((kind) => [kind, Number(counted.find((row) => row.kind === kind)?.n ?? 0)]),
    ) as Record<ProjectDocumentKind, number>;
    return {
      documents: rows.map((row) => ({
        projectId: row.project_id,
        kind: row.kind,
        version: row.version,
        body: row.body,
      })),
      counts,
    };
  }
}
