/** The briefs tables (./migrations/0001_briefs.sql). */
import type { ColumnType, Kysely } from 'kysely';
import type { MorningBrief } from '../../../src/api/contract/attention-inbox.ts';
import type { CoreTables } from '../../core/db/database.ts';

type Json<T> = ColumnType<T, string, string>;

/** What a brief holds besides its envelope. */
export type BriefContent = Pick<MorningBrief, 'finished' | 'failed' | 'waiting' | 'cost' | 'quiet'>;

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type BriefTables = {
  brief_preferences: {
    user_id: string;
    enabled: boolean;
    hour: number;
    time_zone: string;
    updated_at: Date;
  };
  morning_briefs: {
    id: string;
    user_id: string;
    day: string;
    time_zone: string;
    generated_at: Date;
    window_from: Date;
    window_to: Date;
    content: Json<BriefContent>;
    notified_at: Date | null;
  };
};

export type BriefsDb = Kysely<CoreTables & BriefTables>;
export const briefsDb = (db: Kysely<CoreTables>): BriefsDb => db.$extendTables<BriefTables>();
