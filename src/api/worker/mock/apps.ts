/**
 * The apps' mock fragment: the backend's hosted apps (`mock.apps`, ./app-store.ts), seeded here from
 * src/mocks/apps.mock.ts (it holds no data itself). It applies the rules a real server must:
 *  - access: the signed-in person's own apps, apps shared with them, and an app reached with its live share token
 *    (`share` query); changing anything (the document, versions, publishing, deleting records) is the owner's;
 *  - documents: validated with the contract's validator on create, update and restore (`validation`);
 *    updates carry the version they were made from (`conflict` when stale), every change is a new version, a
 *    restore writes an old document as a new version;
 *  - data: records are checked against their collection (`validateAppRecord`), within APP_QUOTAS
 *    (`quota_exceeded`); a code app's storage likewise;
 *  - the code-app bridge's server half: `askAppAssistant` and `proxyAppFetch` only for a code app that declared the
 *    permission, the proxy only to a declared origin (`forbidden`).
 */
import {
  APP_QUOTAS,
  collectionsOf,
  isHttpsOrigin,
  validateAppDocument,
  validateAppRecord,
  type AppAccessQuery,
  type AppCollection,
  type Id,
  type appsApi,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import {
  APP_ASSISTANT_ANSWER,
  APP_PROXY_ANSWER,
  appErrors,
  seedApps,
  createAppsMocks,
} from '../../../mocks/apps.mock.ts';
import { MOCK_ME } from '../../../mocks/people.mock.ts';
import { resolvePlaceholders } from '../../../mocks/placeholders.ts';
import { logParamsOf } from '../backend.ts';
import { AppStore, type StoredApp } from './app-store.ts';
import type { MockFeature, MockFragment } from './context.ts';

/** What a request with a share token logs: the ids, and that a link was used (never the token). */
const accessLog = (path: Readonly<Record<string, string>>, query: AppAccessQuery): unknown => ({
  ...path,
  ...(query.share === undefined ? {} : { viaLink: true }),
});

export const createAppsMock: MockFeature<typeof appsApi> = (mock) => {
  const variants = mock.data.endpoints;
  const { apps } = mock;
  if (!mock.scenario.seedsEmpty('listApps')) apps.seed(resolvePlaceholders(seedApps(), mock.placeholders));

  /** The app, if the signed-in person may open it (else `not_found`: a server never says it exists). */
  const visible = (appId: Id, share?: string): StoredApp => {
    const app = apps.get(appId);
    if (app === undefined || !apps.canSee(app, share)) throw new ApiFailure(appErrors.notFound.error);
    return app;
  };
  /** The app, if the signed-in person may change it. */
  const editable = (appId: Id): StoredApp => {
    const app = visible(appId);
    if (!apps.isOwner(app)) throw new ApiFailure(appErrors.forbidden.error);
    return app;
  };
  const collectionOf = (app: StoredApp, collectionId: string): AppCollection => {
    const collection = collectionsOf(app.document).find((candidate) => candidate.id === collectionId);
    if (collection === undefined) throw new ApiFailure(appErrors.collectionNotFound.error);
    return collection;
  };
  const checkedDocument = (value: unknown) => {
    const result = validateAppDocument(value);
    if (!result.ok) throw new ApiFailure(appErrors.invalidDocument.error);
    return result.document;
  };
  const view = (app: StoredApp) => apps.view(app, MOCK_ME.displayName);
  const codePermissions = (app: StoredApp) => {
    if (app.document.kind !== 'code') throw new ApiFailure(appErrors.notPermitted.error);
    return app.document.permissions;
  };

  return {
    listApps: (params, ctx) =>
      mock.query('listApps', undefined, logParamsOf(params), ctx, variants.listApps, (mode) => {
        if (mode === 'empty') return variants.listApps.empty;
        const { scope = 'mine', kind } = params.query;
        const items = [...apps.values()]
          .filter((app) => (scope === 'mine' ? apps.isOwner(app) : app.sharedWithMe))
          .filter((app) => kind === undefined || app.document.kind === kind)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
          .map((app) => apps.summary(app, MOCK_ME.displayName));
        return { items };
      }),

    getApp: (params, ctx) =>
      mock.query('getApp', undefined, accessLog(params.path, params.query), ctx, variants.getApp, (mode) => {
        if (mode === 'empty' && apps.get(params.path.appId) === undefined) {
          return { ...variants.getApp.empty, id: params.path.appId };
        }
        return view(visible(params.path.appId, params.query.share));
      }),

    createApp: ({ body }, ctx) =>
      mock.mutation('createApp', null, ctx, variants.createApp, () => {
        const document = checkedDocument(body.document);
        const app = apps.create(
          { id: mock.newId(), title: body.title, description: body.description ?? '', document },
          mock.iso(),
          { author: 'user', summary: '' },
        );
        return view(app);
      }),

    updateApp: (params, ctx) =>
      mock.mutation('updateApp', logParamsOf(params), ctx, variants.updateApp, () => {
        const app = editable(params.path.appId);
        const { body } = params;
        if (body.version !== app.version) throw new ApiFailure(appErrors.staleVersion.error);
        const document = body.document === undefined ? undefined : checkedDocument(body.document);
        apps.change(
          app,
          {
            ...(body.title === undefined ? {} : { title: body.title }),
            ...(body.description === undefined ? {} : { description: body.description }),
            ...(document === undefined ? {} : { document }),
          },
          mock.iso(),
          { author: 'user', summary: '' },
        );
        return view(app);
      }),

    deleteApp: (params, ctx) =>
      mock.mutation('deleteApp', logParamsOf(params), ctx, variants.deleteApp, () => {
        const app = editable(params.path.appId);
        apps.delete(app.id);
        return { id: app.id };
      }),

    listAppVersions: (params, ctx) =>
      mock.query('listAppVersions', undefined, logParamsOf(params), ctx, variants.listAppVersions, (mode) => {
        const { appId } = params.path;
        if (mode === 'empty') return { ...variants.listAppVersions.empty, appId };
        return { appId, items: apps.history(editable(appId)) };
      }),

    restoreAppVersion: (params, ctx) =>
      mock.mutation('restoreAppVersion', logParamsOf(params), ctx, variants.restoreAppVersion, () => {
        const app = editable(params.path.appId);
        const version = Number(params.path.version);
        const old = apps.version(app, version);
        if (old === undefined) throw new ApiFailure(appErrors.versionNotFound.error);
        apps.change(
          app,
          { title: old.title, description: old.description, document: checkedDocument(old.document) },
          mock.iso(),
          { author: 'user', summary: '', restoredFrom: version },
        );
        return view(app);
      }),

    listAppRecords: (params, ctx) =>
      mock.query(
        'listAppRecords',
        undefined,
        accessLog(params.path, params.query),
        ctx,
        variants.listAppRecords,
        (mode) => {
          const { appId, collectionId } = params.path;
          if (mode === 'empty') return { collectionId, items: [] };
          const app = visible(appId, params.query.share);
          collectionOf(app, collectionId);
          return { collectionId, items: [...(app.records.get(collectionId) ?? [])] };
        },
      ),

    createAppRecord: (params, ctx) =>
      mock.mutation('createAppRecord', accessLog(params.path, params.query), ctx, variants.createAppRecord, () => {
        const { appId, collectionId } = params.path;
        const app = visible(appId, params.query.share);
        const collection = collectionOf(app, collectionId);
        const { values } = params.body;
        if (validateAppRecord(collection, values).length > 0) throw new ApiFailure(appErrors.invalidRecord.error);
        const records = app.records.get(collectionId) ?? [];
        if (records.length >= APP_QUOTAS.recordsPerCollection) throw new ApiFailure(appErrors.recordQuota.error);
        const record = { id: mock.newId(), values: { ...values }, createdAt: mock.iso() };
        if (!apps.fits(app, JSON.stringify(record).length)) throw new ApiFailure(appErrors.dataQuota.error);
        app.records.set(collectionId, [...records, record]);
        return record;
      }),

    deleteAppRecord: (params, ctx) =>
      mock.mutation('deleteAppRecord', logParamsOf(params), ctx, variants.deleteAppRecord, () => {
        const { appId, collectionId, recordId } = params.path;
        const app = editable(appId);
        collectionOf(app, collectionId);
        const records = app.records.get(collectionId) ?? [];
        if (!records.some((record) => record.id === recordId)) throw new ApiFailure(appErrors.recordNotFound.error);
        app.records.set(
          collectionId,
          records.filter((record) => record.id !== recordId),
        );
        return { id: recordId };
      }),

    clearAppCollection: (params, ctx) =>
      mock.mutation('clearAppCollection', logParamsOf(params), ctx, variants.clearAppCollection, () => {
        const { appId, collectionId } = params.path;
        const app = editable(appId);
        collectionOf(app, collectionId);
        const deleted = app.records.get(collectionId)?.length ?? 0;
        app.records.set(collectionId, []);
        return { collectionId, deleted };
      }),

    publishApp: (params, ctx) =>
      mock.mutation('publishApp', logParamsOf(params), ctx, variants.publishApp, () => {
        const app = editable(params.path.appId);
        app.share ??= { token: mock.newId(), createdAt: mock.iso() };
        return view(app);
      }),

    unpublishApp: (params, ctx) =>
      mock.mutation('unpublishApp', logParamsOf(params), ctx, variants.unpublishApp, () => {
        const app = editable(params.path.appId);
        app.share = null;
        return view(app);
      }),

    getAppStorage: (params, ctx) =>
      mock.query('getAppStorage', undefined, logParamsOf(params), ctx, variants.getAppStorage, (mode) => {
        const { appId } = params.path;
        if (mode === 'empty') return { appId, entries: {} };
        const app = visible(appId);
        if (!codePermissions(app).storage) throw new ApiFailure(appErrors.notPermitted.error);
        return { appId, entries: Object.fromEntries(app.storage) };
      }),

    setAppStorageItem: (params, ctx) =>
      mock.mutation('setAppStorageItem', logParamsOf(params), ctx, variants.setAppStorageItem, () => {
        const { appId, key } = params.path;
        const app = visible(appId);
        if (!codePermissions(app).storage) throw new ApiFailure(appErrors.notPermitted.error);
        const { value } = params.body;
        if (value === null) {
          app.storage.delete(key);
        } else {
          if (value.length > APP_QUOTAS.storageValue) throw new ApiFailure(appErrors.invalidStorage.error);
          if (!app.storage.has(key) && app.storage.size >= APP_QUOTAS.storageKeys) {
            throw new ApiFailure(appErrors.storageQuota.error);
          }
          const growth = value.length - (app.storage.get(key)?.length ?? -key.length);
          if (!apps.fits(app, growth)) throw new ApiFailure(appErrors.dataQuota.error);
          app.storage.set(key, value);
        }
        return { appId, entries: Object.fromEntries(app.storage) };
      }),

    askAppAssistant: (params, ctx) =>
      mock.mutation('askAppAssistant', logParamsOf(params), ctx, variants.askAppAssistant, () => {
        const app = visible(params.path.appId);
        if (!codePermissions(app).ai) throw new ApiFailure(appErrors.notPermitted.error);
        return { text: resolvePlaceholders(APP_ASSISTANT_ANSWER, mock.placeholders) };
      }),

    proxyAppFetch: (params, ctx) =>
      mock.mutation('proxyAppFetch', logParamsOf(params), ctx, variants.proxyAppFetch, () => {
        const app = visible(params.path.appId);
        const { url } = params.body;
        const origin = URL.canParse(url) ? new URL(url).origin : '';
        if (!isHttpsOrigin(origin) || !codePermissions(app).fetchOrigins.includes(origin)) {
          throw new ApiFailure(appErrors.notPermitted.error);
        }
        return APP_PROXY_ANSWER;
      }),
    // @gen:handlers
  };
};

/** Apps's fragment for the mock backend's table (./fragments.ts): loaded on the first apps request. */
export const appsMockFragment: MockFragment<typeof appsApi> = {
  data: createAppsMocks,
  provides: () => ({ apps: new AppStore(MOCK_ME.id) }),
  handlers: createAppsMock,
};
