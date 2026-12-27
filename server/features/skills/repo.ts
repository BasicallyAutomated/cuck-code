/** The skills table (./migrations/0001_code_skills.sql) and the handle the service queries it through. */
import type { ColumnType, Generated, Kysely, Selectable } from 'kysely';
import type { SkillLevel } from '../../../src/api/contract/index.ts';
import type { CoreTables } from '../../core/db/database.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type SkillTables = {
  code_skills: {
    id: Generated<string>;
    level: SkillLevel;
    project_id: string | null;
    org_id: string | null;
    owner_id: string | null;
    name: string;
    description: string;
    body: string;
    argument_hint: string | null;
    /** jsonb: written as JSON text. */
    allowed_tools: ColumnType<readonly string[], string, string>;
    disable_model_invocation: boolean;
    user_invocable: boolean;
    version: Generated<number>;
    source: Generated<'manual' | 'import'>;
    created_by: string | null;
    updated_by: string | null;
    created_at: Date;
    updated_at: Date;
  };
};

export type SkillsDb = Kysely<CoreTables & SkillTables>;
export const skillsDb = (db: Kysely<CoreTables>): SkillsDb => db.$extendTables<SkillTables>();
export type SkillRow = Selectable<SkillTables['code_skills']>;
