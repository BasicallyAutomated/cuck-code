/**
 * Stub data for databases and deployments (src/api/contract/databases.ts): ALL of its mock data lives here, keyed by
 * endpoint id (the `?mock=` grammar picks a variant). The populated set is AutoHUB's: a PostgreSQL database reached
 * through the workstation, a SQLite file of a side service, and the two live deployments (shop.example,
 * hub.example), linked to the sample project with their notes. Timestamps are fixed relative to MOCK_EPOCH_MS.
 */
import type {
  DatabaseChangeProposal,
  DatabaseRows,
  DatabaseTableList,
  DeploymentControlProposal,
  LinkedDatabase,
  LinkedDatabaseList,
  LinkedDeployment,
  LinkedDeploymentList,
  ProjectResources,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { SAMPLE_PROJECT_ID } from './code.mock.ts';
import { apiError } from './errors.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const DAY_MS = 86_400_000;
const at = (daysAgo: number): string => new Date(MOCK_EPOCH_MS - daysAgo * DAY_MS).toISOString();

export const HUB_DATABASE: LinkedDatabase = {
  id: 'db-autohub',
  name: 'AutoHUB production',
  engine: 'postgres',
  filePath: null,
  machineId: 'machine-workstation',
  machineFolder: '/srv/work',
  credentialName: 'AUTOHUB_PG',
  notes:
    'Users are soft-deleted (deleted_at); never hard-delete a row of users. Migrations run from the hub, not here.',
  projectIds: [SAMPLE_PROJECT_ID],
  canManage: true,
  createdAt: at(30),
  updatedAt: at(2),
};

export const SIDE_DATABASE: LinkedDatabase = {
  id: 'db-relay-cache',
  name: 'Relay cache',
  engine: 'sqlite',
  filePath: '/srv/relay/cache.db',
  machineId: null,
  machineFolder: null,
  credentialName: null,
  notes: '',
  projectIds: [],
  canManage: true,
  createdAt: at(12),
  updatedAt: at(12),
};

export const MOCK_DATABASES: readonly LinkedDatabase[] = [HUB_DATABASE, SIDE_DATABASE];

export const PRECISION_DEPLOYMENT: LinkedDeployment = {
  id: 'dep-shophub',
  targetId: 'shophub',
  name: 'shop.example',
  url: 'https://shop.example',
  notes: 'Restart the queue worker after a restart of the web service; the health check takes about 40 s.',
  projectIds: [SAMPLE_PROJECT_ID],
  onDesk: true,
  canManage: true,
  createdAt: at(30),
  updatedAt: at(5),
};

export const CASA_DEPLOYMENT: LinkedDeployment = {
  id: 'dep-home-lab',
  targetId: 'home-lab',
  name: 'hub.example',
  url: 'https://hub.example',
  notes: 'Shares the AutoHUB database; stop it before a restore.',
  projectIds: [SAMPLE_PROJECT_ID],
  onDesk: true,
  canManage: true,
  createdAt: at(30),
  updatedAt: at(30),
};

export const MOCK_DEPLOYMENTS: readonly LinkedDeployment[] = [PRECISION_DEPLOYMENT, CASA_DEPLOYMENT];

export const DATABASE_TABLES: DatabaseTableList = {
  tables: [
    {
      schema: 'public',
      name: 'users',
      kind: 'table',
      columns: [
        { name: 'id', type: 'integer', nullable: false, primaryKey: true },
        { name: 'email', type: 'text', nullable: false, primaryKey: false },
        { name: 'display_name', type: 'text', nullable: true, primaryKey: false },
        { name: 'deleted_at', type: 'timestamp with time zone', nullable: true, primaryKey: false },
      ],
    },
    {
      schema: 'public',
      name: 'active_users',
      kind: 'view',
      columns: [
        { name: 'id', type: 'integer', nullable: true, primaryKey: false },
        { name: 'email', type: 'text', nullable: true, primaryKey: false },
      ],
    },
  ],
};

export const DATABASE_ROWS: DatabaseRows = {
  columns: ['id', 'email', 'display_name', 'deleted_at'],
  rows: [
    [1, 'alex@example.com', 'Alex', null],
    [2, 'grace@example.com', 'Grace Hopper', null],
    [3, 'alan@example.com', 'Alan Turing', '2026-11-30 10:12:00+00'],
  ],
  offset: 0,
  limit: 100,
  hasMore: false,
  ms: 42,
};

export const DATABASE_CHANGE: DatabaseChangeProposal = {
  approvalId: 'approval-db-change',
  preview: {
    database: HUB_DATABASE.name,
    engine: 'postgres',
    table: 'public.users',
    operation: 'update',
    statement: `UPDATE "public"."users" SET "display_name" = 'Grace B. Hopper' WHERE "id" = 2`,
    before: { ...DATABASE_ROWS, rows: [DATABASE_ROWS.rows[1] ?? []], ms: 18 },
    values: { display_name: 'Grace B. Hopper' },
  },
};

export const DEPLOYMENT_CONTROL: DeploymentControlProposal = {
  approvalId: 'approval-deploy-restart',
  action: 'restart',
  targetId: PRECISION_DEPLOYMENT.targetId,
};

export const DATABASE_ERRORS = {
  noDatabase: apiError('not_found', 'The database does not exist.', 'mock-req-database', false),
  noDeployment: apiError('not_found', 'The deployment does not exist.', 'mock-req-deployment', false),
  readOnly: apiError(
    'validation',
    'Only one read statement runs here (SELECT, WITH, EXPLAIN, SHOW, VALUES or a read PRAGMA).',
    'mock-req-database-read-only',
    false,
  ),
};

const unavailable = (what: string, id: string) =>
  apiError('unavailable', `${what} are temporarily unavailable.`, `mock-req-${id}`, true);
const failed = (what: string, id: string) => apiError('validation', what, `mock-req-${id}`, false);

export function createDatabasesMocks() {
  return {
    listLinkedDatabases: {
      populated: { databases: MOCK_DATABASES },
      empty: { databases: [] },
      error: unavailable('Databases', 'list-databases'),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<LinkedDatabaseList>,
    createLinkedDatabase: {
      success: SIDE_DATABASE,
      error: failed('The database could not be added.', 'create-database'),
    } satisfies MockMutationVariants<LinkedDatabase>,
    updateLinkedDatabase: {
      success: HUB_DATABASE,
      error: failed('The database could not be changed.', 'update-database'),
    } satisfies MockMutationVariants<LinkedDatabase>,
    deleteLinkedDatabase: {
      success: null,
      error: failed('The database could not be removed.', 'delete-database'),
    } satisfies MockMutationVariants<null>,
    linkDatabaseToProject: {
      success: HUB_DATABASE,
      error: failed('The database could not be linked.', 'link-database'),
    } satisfies MockMutationVariants<LinkedDatabase>,
    unlinkDatabaseFromProject: {
      success: HUB_DATABASE,
      error: failed('The database could not be unlinked.', 'unlink-database'),
    } satisfies MockMutationVariants<LinkedDatabase>,
    listDatabaseTables: {
      populated: DATABASE_TABLES,
      empty: { tables: [] },
      error: unavailable('The tables', 'list-database-tables'),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<DatabaseTableList>,
    listDatabaseRows: {
      populated: DATABASE_ROWS,
      empty: { ...DATABASE_ROWS, rows: [] },
      error: unavailable('The rows', 'list-database-rows'),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<DatabaseRows>,
    runDatabaseQuery: {
      success: DATABASE_ROWS,
      error: DATABASE_ERRORS.readOnly,
    } satisfies MockMutationVariants<DatabaseRows>,
    proposeDatabaseChange: {
      success: DATABASE_CHANGE,
      error: failed('The change could not be filed.', 'propose-database-change'),
    } satisfies MockMutationVariants<DatabaseChangeProposal>,
    listLinkedDeployments: {
      populated: {
        deployments: MOCK_DEPLOYMENTS,
        targets: [
          { id: 'shophub', name: 'shop.example', linked: true },
          { id: 'home-lab', name: 'hub.example', linked: true },
          { id: 'relay', name: 'Relay', linked: false },
        ],
      },
      empty: { deployments: [], targets: [] },
      error: unavailable('Deployments', 'list-deployments'),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<LinkedDeploymentList>,
    createLinkedDeployment: {
      success: CASA_DEPLOYMENT,
      error: failed('The deployment could not be added.', 'create-deployment'),
    } satisfies MockMutationVariants<LinkedDeployment>,
    updateLinkedDeployment: {
      success: PRECISION_DEPLOYMENT,
      error: failed('The deployment could not be changed.', 'update-deployment'),
    } satisfies MockMutationVariants<LinkedDeployment>,
    deleteLinkedDeployment: {
      success: null,
      error: failed('The deployment could not be removed.', 'delete-deployment'),
    } satisfies MockMutationVariants<null>,
    linkDeploymentToProject: {
      success: PRECISION_DEPLOYMENT,
      error: failed('The deployment could not be linked.', 'link-deployment'),
    } satisfies MockMutationVariants<LinkedDeployment>,
    unlinkDeploymentFromProject: {
      success: PRECISION_DEPLOYMENT,
      error: failed('The deployment could not be unlinked.', 'unlink-deployment'),
    } satisfies MockMutationVariants<LinkedDeployment>,
    controlDeployment: {
      success: DEPLOYMENT_CONTROL,
      error: failed('The request could not be filed.', 'control-deployment'),
    } satisfies MockMutationVariants<DeploymentControlProposal>,
    listProjectResources: {
      populated: { databases: [HUB_DATABASE], deployments: MOCK_DEPLOYMENTS },
      empty: { databases: [], deployments: [] },
      error: unavailable('Linked resources', 'list-project-resources'),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<ProjectResources>,
    // @gen:mock-variants
  };
}
