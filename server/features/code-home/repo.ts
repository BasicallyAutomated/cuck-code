/** The Code tab home's tables (./migrations/0001_code_home.sql): the person's folders, placements and project pins. */
import type { Generated, Kysely } from 'kysely';
import type { CoreTables } from '../../core/db/database.ts';
import type { CodeProjectTables } from '../code/projects-repo.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type CodeHomeTables = {
  code_project_groups: {
    id: Generated<string>;
    user_id: string;
    org_id: string | null;
    name: string;
    name_key: string;
    pinned_at: Date | null;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
  code_project_group_items: {
    user_id: string;
    project_id: string;
    group_id: string;
    added_at: Generated<Date>;
  };
  code_project_pins: {
    user_id: string;
    project_id: string;
    pinned_at: Date;
  };
};

export type CodeHomeDb = Kysely<CoreTables & CodeProjectTables & CodeHomeTables>;
export const codeHomeDb = (db: Kysely<CoreTables>): CodeHomeDb =>
  db.$extendTables<CodeProjectTables>().$extendTables<CodeHomeTables>();
