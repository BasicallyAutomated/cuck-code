/** The attention tables (./migrations/0001_attention.sql) and their row ⇄ contract mapping. */
import type { QuestionBatchPartShape } from '@cuckcode/agent-runtime';
import type { ColumnType, Kysely, Selectable } from 'kysely';
import type { AttentionItem, AttentionKind, AttentionSource } from '../../../src/api/contract/attention.ts';
import type { CoreTables } from '../../core/db/database.ts';

type Json<T> = ColumnType<T, string, string>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type AttentionTables = {
  attention_items: {
    id: string;
    user_id: string;
    org_id: string | null;
    kind: AttentionKind;
    dedupe_key: string;
    project_id: string;
    source: Json<AttentionSource>;
    title: string;
    part_id: string | null;
    urgency: 'normal' | 'high';
    status: 'open' | 'done' | 'dismissed';
    read_at: Date | null;
    created_at: Date;
    resolved_at: Date | null;
  };
  attention_batches: {
    id: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    session_id: string;
    part: Json<QuestionBatchPartShape>;
    attention_id: string | null;
    created_at: Date;
    updated_at: Date;
  };
  question_follow_ups: {
    id: string;
    user_id: string;
    org_id: string | null;
    project_id: string;
    session_id: string;
    batch_id: string;
    question_id: string;
    title: string;
    status: 'open' | 'done';
    created_at: Date;
  };
};

export type AttentionDb = Kysely<CoreTables & AttentionTables>;
export const attentionDb = (db: Kysely<CoreTables>): AttentionDb => db.$extendTables<AttentionTables>();

export type ItemRow = Selectable<AttentionTables['attention_items']>;

/** The contract's item, with whether the person has read it (`readAt` is the inbox's own, not the contract's). */
export function toItem(row: ItemRow): AttentionItem & { readonly read: boolean } {
  return {
    id: row.id,
    kind: row.kind,
    projectId: row.project_id,
    source: row.source,
    title: row.title,
    personId: row.user_id,
    partId: row.part_id,
    status: row.status,
    urgency: row.urgency,
    createdAt: row.created_at.toISOString(),
    resolvedAt: row.resolved_at === null ? null : row.resolved_at.toISOString(),
    read: row.read_at !== null,
  };
}
