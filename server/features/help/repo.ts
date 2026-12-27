/** The help module's tables. */
import type { Kysely } from 'kysely';
import type { FeedbackCategory, FeedbackDiagnostics } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { UploadsTables } from '../uploads/repo.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type HelpTables = {
  feedback: {
    id: string;
    user_id: string;
    org_id: string | null;
    category: FeedbackCategory;
    message: string;
    /** A `uuid[]` on the old hosted database; JSON text of the list on SQLite (read through `attachmentIdsOf`). */
    attachment_ids: string[] | string;
    /** Written as JSON text; read back parsed. */
    diagnostics: FeedbackDiagnostics | string | null;
    created_at: Date;
  };
};

export type HelpDb = Kysely<CoreTables & UploadsTables & HelpTables>;

export const helpDb = (db: Kysely<CoreTables>): HelpDb => db.$extendTables<UploadsTables & HelpTables>();

/**
 * A feedback row's screenshot ids as the same list on both dialects: the old hosted database answers the `uuid[]` as an array,
 * SQLite keeps the JSON text its driver bound (or `{}`, the column's the old hosted database default). Anything else reads as none.
 */
export function attachmentIdsOf(value: unknown): string[] {
  let list: unknown = value;
  if (typeof value === 'string') {
    if (value === '{}' || value === '') return [];
    try {
      list = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(list) && list.every((item) => typeof item === 'string') ? [...list] : [];
}
