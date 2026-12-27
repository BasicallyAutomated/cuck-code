/**
 * The previews module's tables (./migrations/0001_previews.sql): server-wide, read and written only here, in the
 * system scope, after the module's own access decision (a public page's viewer has no session to scope by).
 */
import type { Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { ShareMode } from './access.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type PreviewTables = {
  preview_live: {
    project_id: string;
    port: number;
    command: string | null;
    share_mode: ShareMode;
    password_hash: string | null;
    updated_by: string;
    updated_at: Date;
  };
  preview_pages: {
    id: string;
    project_id: string;
    name: string;
    current_version: number | null;
    share_mode: ShareMode;
    password_hash: string | null;
    mp_command: string | null;
    mp_port: number | null;
    mp_max_players: number | null;
    mp_time_seconds: number | null;
    mp_machine_id: string | null;
    mp_machine_folder: string | null;
    mp_machine_user: string | null;
    created_by: string;
    created_at: Date;
    updated_at: Date;
  };
  preview_versions: {
    page_id: string;
    version: number;
    bytes: number | string;
    files: number;
    note: string | null;
    check_json: string;
    created_by: string;
    created_at: Date;
  };
  preview_people: {
    target_kind: 'live' | 'page';
    target_id: string;
    user_id: string;
  };
  preview_choices: {
    id: string;
    project_id: string;
    session_id: string;
    asked_by: string;
    question: string;
    options_json: string;
    status: 'open' | 'picked';
    picked_option: string | null;
    picked_by: string | null;
    picked_at: Date | null;
    created_at: Date;
  };
  preview_storage: {
    page_id: string;
    viewer: string;
    data: string;
    bytes: number;
    updated_at: Date;
  };
};

export type PreviewsDb = Kysely<CoreTables & PreviewTables>;

/** The system-scope handle on the module's tables (see the file header for why it is the system scope). */
export const previewsDb = (db: Kysely<CoreTables>): PreviewsDb => db.$extendTables<PreviewTables>();

export type LiveRow = PreviewTables['preview_live'];
export type PageRow = PreviewTables['preview_pages'];
export type VersionRow = PreviewTables['preview_versions'];
export type ChoiceRow = PreviewTables['preview_choices'];

/** A JSON argv column, or null. */
export function argvOf(text: string | null): readonly string[] | null {
  if (text === null) return null;
  const value: unknown = JSON.parse(text);
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : null;
}
