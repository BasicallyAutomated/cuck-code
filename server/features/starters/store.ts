/**
 * The starters' database side (A5.8): the published starters table (./migrations), the built-in hub starters beside
 * it (./hub.ts), and the projects service behind `StarterProjectsPort`.
 *
 * Reads run in the request's own row-level-security transaction, whose policy is ./rules.ts `visibleTo` again: a query
 * that forgot the rule still cannot read another organisation's starter. The service filters by the same rule too.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Kysely, Selectable } from 'kysely';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import type { AppServices } from '../../core/module.ts';
import { createProject } from '../code/projects-service.ts';
import { initializeProject } from '../code/sample.ts';
import { openForCode } from '../code/workspace.ts';
import { HUB_STARTERS } from './hub.ts';
import { safeRelativePath } from './rules.ts';
import type { StarterProjectsPort, StarterStore } from './service.ts';
import type { Starter, StarterFile, StarterKind, StarterLevel } from './types.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs T to be a Record
export type StarterTables = {
  code_starters: {
    id: string;
    level: StarterLevel;
    kind: StarterKind;
    org_id: string | null;
    owner_user_id: string | null;
    title: string;
    description: string;
    instructions: string;
    files: string;
    tags: string;
    published_by: string | null;
    created_at: Date;
    updated_at: Date;
  };
};

type Row = Selectable<StarterTables['code_starters']>;
export const startersDb = (db: Kysely<CoreTables>) => db.$extendTables<StarterTables>();

/** A jsonb column as stored (pg answers objects; a text driver answers strings). */
const json = (value: unknown): unknown => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);

export interface StoredStarter extends Starter {
  readonly builtIn: boolean;
  readonly updatedAt: Date;
}

const starterOf = (row: Row): StoredStarter => ({
  id: row.id,
  level: row.level,
  kind: row.kind,
  orgId: row.org_id,
  ownerUserId: row.owner_user_id,
  title: row.title,
  description: row.description,
  instructions: row.instructions,
  files: json(row.files) as readonly StarterFile[],
  tags: json(row.tags) as readonly string[],
  builtIn: false,
  updatedAt: row.updated_at,
});

/** When the built-in starters count as updated (the server's start; they change only with a release). */
const BUILT_IN_AT = new Date(0);

export const builtInStarters = (): readonly StoredStarter[] =>
  HUB_STARTERS.map((starter) => ({ ...starter, builtIn: true, updatedAt: BUILT_IN_AT }));

/** The starters `db` (the request's tenant transaction) may read, built-in ones first. */
export function pgStarterStore(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
): Omit<StarterStore, 'get' | 'all'> & {
  get(id: string): Promise<StoredStarter | null>;
  all(): Promise<readonly StoredStarter[]>;
} {
  const sdb = startersDb(db);
  const stored = async (): Promise<readonly StoredStarter[]> => [
    ...builtInStarters(),
    ...(await sdb.selectFrom('code_starters').selectAll().execute()).map(starterOf),
  ];
  return {
    async put(starter) {
      const now = services.now();
      await sdb
        .insertInto('code_starters')
        .values({
          id: starter.id,
          level: starter.level,
          kind: starter.kind,
          org_id: starter.orgId,
          owner_user_id: starter.ownerUserId,
          title: starter.title,
          description: starter.description,
          instructions: starter.instructions,
          files: JSON.stringify(starter.files),
          tags: JSON.stringify(starter.tags),
          published_by: principal.userId,
          created_at: now,
          updated_at: now,
        })
        .execute();
    },
    async get(id) {
      return (await stored()).find((starter) => starter.id === id) ?? null;
    },
    all: stored,
  };
}

/**
 * The projects service behind a starter: a new empty project (the caller's organisation, or personal without one),
 * made exactly as `createCodeProject` makes one, then each file written under its folder.
 */
export function codeProjectsPort(
  db: Kysely<CoreTables>,
  services: AppServices,
  principal: Principal,
): StarterProjectsPort {
  return {
    async createProject(input) {
      const project = await createProject(db, services, principal, {
        name: input.name,
        scope: input.orgId === null ? 'personal' : 'org',
        source: { kind: 'empty' },
      });
      await initializeProject(db, services, principal, project, { kind: 'empty' });
      return { id: project.id };
    },
    async writeFile(projectId, relative, content) {
      // ./rules.ts already refused an unsafe path; the folder check stays here too (a starter is data someone typed).
      if (!safeRelativePath(relative)) throw new Error(`unsafe starter path ${relative}`);
      const { dir } = await openForCode(db, services, principal, projectId, 'work');
      const target = path.resolve(dir, relative);
      if (!target.startsWith(path.resolve(dir) + path.sep)) throw new Error(`unsafe starter path ${relative}`);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, 'utf8');
    },
  };
}
