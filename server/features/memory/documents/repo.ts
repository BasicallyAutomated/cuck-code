/** The project documents' tables (./migrations/0001_project_documents.sql). */
import type { Kysely } from 'kysely';
import type { ProjectDocumentKind } from '../../../../src/api/contract/index.ts';
import type { CoreTables } from '../../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type DocumentTables = {
  project_documents: {
    id: string;
    org_id: string;
    project_id: string;
    kind: ProjectDocumentKind;
    current_version: number;
    updated_at: Date;
  };
  project_document_versions: {
    document_id: string;
    org_id: string;
    version: number;
    body: string;
    author_kind: 'agent' | 'person';
    author_id: string | null;
    session_id: string | null;
    created_at: Date;
  };
};

export type DocumentsDb = Kysely<CoreTables & DocumentTables>;
export const documentsDb = (db: Kysely<CoreTables>): DocumentsDb => db.$extendTables<DocumentTables>();
