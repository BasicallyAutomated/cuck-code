/**
 * Databases and deployments' mock fragment (src/api/contract/databases.ts): serves src/mocks/databases.mock.ts and
 * keeps each change (add, change, remove, link, unlink). Browsing answers the sample tables and rows; a query that is
 * not one read statement is refused as the engine refuses it; a row change or a stop/restart answers a filed card.
 */
import type { ApiError, DatabaseRows, databasesApi, LinkedDatabase, LinkedDeployment } from '../../contract/index.ts';
import {
  createDatabasesMocks,
  DATABASE_ERRORS,
  MOCK_DATABASES,
  MOCK_DEPLOYMENTS,
} from '../../../mocks/databases.mock.ts';
import { codeApi } from '../../contract/code.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** The first word the engine's read guard lets through (server/features/databases/guard.ts). */
const READ_START = /^\s*(select|with|explain|show|values|pragma)\b/i;

export const createDatabasesMock: MockFeature<typeof databasesApi> = (mock) => {
  const data = mock.data.endpoints;
  const databases = new Map<string, LinkedDatabase>(MOCK_DATABASES.map((each) => [each.id, each]));
  const deployments = new Map<string, LinkedDeployment>(MOCK_DEPLOYMENTS.map((each) => [each.id, each]));
  const fail = (error: ApiError): never => {
    throw new ApiFailure(error.error);
  };
  /** A project the workspace does not hold is `not_found`, ahead of anything else (the link and the list name it). */
  const project = (projectId: string): void => {
    mock.code?.requireProject(projectId);
  };
  const database = (id: string) => databases.get(id) ?? fail(DATABASE_ERRORS.noDatabase);
  const deployment = (id: string) => deployments.get(id) ?? fail(DATABASE_ERRORS.noDeployment);
  const keep = <T extends { readonly id: string }>(map: Map<string, T>, next: T): T => {
    map.set(next.id, next);
    return next;
  };
  const linked = (ids: readonly string[], projectId: string, on: boolean) =>
    on ? (ids.includes(projectId) ? ids : [...ids, projectId]) : ids.filter((id) => id !== projectId);
  const page = (rows: DatabaseRows, offset: number, limit: number): DatabaseRows => ({
    ...rows,
    rows: rows.rows.slice(offset, offset + limit),
    offset,
    limit,
    hasMore: rows.rows.length > offset + limit,
  });
  return {
    listLinkedDatabases: (_params, ctx) =>
      mock.query('listLinkedDatabases', undefined, null, ctx, data.listLinkedDatabases, (mode) =>
        mode === 'empty' ? data.listLinkedDatabases.empty : { databases: [...databases.values()] },
      ),
    createLinkedDatabase: ({ body }, ctx) =>
      mock.mutation('createLinkedDatabase', null, ctx, data.createLinkedDatabase, () =>
        keep(databases, {
          id: mock.newId(),
          name: body.name.trim(),
          engine: body.engine,
          filePath: body.engine === 'sqlite' ? (body.filePath ?? null) : null,
          machineId: body.engine === 'postgres' ? (body.machineId ?? null) : null,
          machineFolder: body.engine === 'postgres' ? (body.machineFolder ?? null) : null,
          credentialName: body.engine === 'postgres' ? (body.credentialName ?? null) : null,
          notes: body.notes ?? '',
          projectIds: [],
          canManage: true,
          createdAt: mock.iso(),
          updatedAt: mock.iso(),
        }),
      ),
    updateLinkedDatabase: ({ path, body }, ctx) =>
      mock.mutation('updateLinkedDatabase', null, ctx, data.updateLinkedDatabase, () =>
        keep(databases, { ...database(path.databaseId), ...body, updatedAt: mock.iso() }),
      ),
    deleteLinkedDatabase: ({ path }, ctx) =>
      mock.mutation('deleteLinkedDatabase', null, ctx, data.deleteLinkedDatabase, () => {
        database(path.databaseId);
        databases.delete(path.databaseId);
        return null;
      }),
    linkDatabaseToProject: ({ path }, ctx) =>
      mock.mutation('linkDatabaseToProject', null, ctx, data.linkDatabaseToProject, () => {
        project(path.projectId);
        const found = database(path.databaseId);
        return keep(databases, { ...found, projectIds: linked(found.projectIds, path.projectId, true) });
      }),
    unlinkDatabaseFromProject: ({ path }, ctx) =>
      mock.mutation('unlinkDatabaseFromProject', null, ctx, data.unlinkDatabaseFromProject, () => {
        project(path.projectId);
        const found = database(path.databaseId);
        return keep(databases, { ...found, projectIds: linked(found.projectIds, path.projectId, false) });
      }),
    listDatabaseTables: ({ path }, ctx) =>
      mock.query('listDatabaseTables', path.databaseId, null, ctx, data.listDatabaseTables, (mode) => {
        database(path.databaseId);
        return mode === 'empty' ? data.listDatabaseTables.empty : data.listDatabaseTables.populated;
      }),
    listDatabaseRows: ({ path, query }, ctx) =>
      mock.query('listDatabaseRows', path.databaseId, null, ctx, data.listDatabaseRows, (mode) => {
        database(path.databaseId);
        const rows = mode === 'empty' ? data.listDatabaseRows.empty : data.listDatabaseRows.populated;
        return page(rows, query.offset ?? 0, query.limit ?? 100);
      }),
    runDatabaseQuery: ({ path, body }, ctx) =>
      mock.mutation('runDatabaseQuery', null, ctx, data.runDatabaseQuery, () => {
        database(path.databaseId);
        if (!READ_START.test(body.sql) || body.sql.replace(/;\s*$/, '').includes(';')) fail(DATABASE_ERRORS.readOnly);
        return page(data.runDatabaseQuery.success, 0, body.limit ?? 100);
      }),
    proposeDatabaseChange: ({ path, body }, ctx) =>
      mock.mutation('proposeDatabaseChange', null, ctx, data.proposeDatabaseChange, () => {
        const found = database(path.databaseId);
        const sample = data.proposeDatabaseChange.success;
        return {
          approvalId: mock.newId(),
          preview: {
            ...sample.preview,
            database: found.name,
            engine: found.engine,
            table: body.schema === undefined ? body.table : `${body.schema}.${body.table}`,
            operation: body.operation,
            values: body.operation === 'delete' ? null : (body.values ?? {}),
            before: body.operation === 'insert' ? null : sample.preview.before,
          },
        };
      }),
    listLinkedDeployments: (_params, ctx) =>
      mock.query('listLinkedDeployments', undefined, null, ctx, data.listLinkedDeployments, (mode) => {
        if (mode === 'empty') return data.listLinkedDeployments.empty;
        const listed = new Set([...deployments.values()].map((each) => each.targetId));
        return {
          deployments: [...deployments.values()],
          targets: data.listLinkedDeployments.populated.targets.map((each) => ({
            ...each,
            linked: listed.has(each.id),
          })),
        };
      }),
    createLinkedDeployment: ({ body }, ctx) =>
      mock.mutation('createLinkedDeployment', null, ctx, data.createLinkedDeployment, () => {
        const target = data.listLinkedDeployments.populated.targets.find((each) => each.id === body.targetId);
        return keep(deployments, {
          id: mock.newId(),
          targetId: body.targetId,
          name: target?.name ?? body.targetId,
          url: body.url ?? null,
          notes: body.notes ?? '',
          projectIds: [],
          onDesk: target !== undefined,
          canManage: true,
          createdAt: mock.iso(),
          updatedAt: mock.iso(),
        });
      }),
    updateLinkedDeployment: ({ path, body }, ctx) =>
      mock.mutation('updateLinkedDeployment', null, ctx, data.updateLinkedDeployment, () =>
        keep(deployments, { ...deployment(path.deploymentId), ...body, updatedAt: mock.iso() }),
      ),
    deleteLinkedDeployment: ({ path }, ctx) =>
      mock.mutation('deleteLinkedDeployment', null, ctx, data.deleteLinkedDeployment, () => {
        deployment(path.deploymentId);
        deployments.delete(path.deploymentId);
        return null;
      }),
    linkDeploymentToProject: ({ path }, ctx) =>
      mock.mutation('linkDeploymentToProject', null, ctx, data.linkDeploymentToProject, () => {
        project(path.projectId);
        const found = deployment(path.deploymentId);
        return keep(deployments, { ...found, projectIds: linked(found.projectIds, path.projectId, true) });
      }),
    unlinkDeploymentFromProject: ({ path }, ctx) =>
      mock.mutation('unlinkDeploymentFromProject', null, ctx, data.unlinkDeploymentFromProject, () => {
        project(path.projectId);
        const found = deployment(path.deploymentId);
        return keep(deployments, { ...found, projectIds: linked(found.projectIds, path.projectId, false) });
      }),
    controlDeployment: ({ path, body }, ctx) =>
      mock.mutation('controlDeployment', null, ctx, data.controlDeployment, () => ({
        approvalId: mock.newId(),
        action: body.action,
        targetId: deployment(path.deploymentId).targetId,
      })),
    listProjectResources: ({ path }, ctx) =>
      mock.query('listProjectResources', path.projectId, null, ctx, data.listProjectResources, (mode) => {
        project(path.projectId);
        return mode === 'empty'
          ? data.listProjectResources.empty
          : {
              databases: [...databases.values()].filter((each) => each.projectIds.includes(path.projectId)),
              deployments: [...deployments.values()].filter((each) => each.projectIds.includes(path.projectId)),
            };
      }),
    // @gen:handlers
  };
};

/** Databases' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const databasesMockFragment: MockFragment<typeof databasesApi> = {
  needs: [codeApi],
  data: createDatabasesMocks,
  handlers: createDatabasesMock,
};
