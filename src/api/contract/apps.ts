/**
 * The apps API: hosting for small apps people and the assistant make inside the product (the Apps tab, the chat's
 * `app` parts). The document itself is ./app-document.ts; this file is how it is stored, versioned, shared and used:
 *
 *  - apps: list (mine / shared with me), get, create, update (optimistic `version`, like documents), delete;
 *  - versions: every update keeps the previous document; `restoreAppVersion` rolls back by writing an old document
 *    as a NEW version (history is never lost);
 *  - data: each block app's own collections (records), within APP_QUOTAS; code apps get a small key-value store;
 *  - sharing: `publishApp` makes a share link (anyone with it may open and use the app), `unpublishApp` revokes it;
 *    a link opens `getApp` with `share=<token>`;
 *  - the code-app bridge's server half: ask the assistant, fetch through the proxy allowlist (capability
 *    `apps.code`).
 *
 * A server validates every document it stores with the same rules (`validateAppDocument`) and answers `validation`
 * otherwise. Shared beyond the Apps tab: the chat shows apps its replies made (src/features/chat), so
 * `pnpm feature:remove apps` keeps this API while chat calls it. Backend checklist:
 * docs/recipes/connect-app-hosting.md.
 */
import type { AppDocument, AppFieldValue, AppKind } from './app-document.ts';
import type { Id, IsoTimestamp } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';

export { APP_QUOTAS } from '@cuckcode/ui/internal/contract/app-quotas.ts';

/** Whose apps a list shows: the signed-in person's own, or the ones others shared with them. */
export type AppScope = 'mine' | 'shared';

/** Who may open an app besides its owner: nobody, or anyone with its share link. */
export type AppVisibility = 'private' | 'link';

/** Who made the latest version: the person (the builder) or the assistant (a chat reply). */
export type AppAuthor = 'user' | 'assistant';

export interface AppOwner {
  readonly id: Id;
  readonly displayName: string;
}

/** One app in a list: no document. */
export interface AppSummary {
  readonly id: Id;
  readonly title: string;
  /** May be empty. */
  readonly description: string;
  readonly kind: AppKind;
  readonly owner: AppOwner;
  readonly visibility: AppVisibility;
  /** Increments on every change (the document, the title); send it back with an update. */
  readonly version: number;
  readonly createdAt: IsoTimestamp;
  readonly updatedAt: IsoTimestamp;
}

/**
 * The share link of a published app. The client makes the link from the token (the app's page in the Apps tab with
 * `?share=<token>`), so the link follows the client's routes; a link opens `getApp(appId, { share: token })`.
 */
export interface AppShare {
  readonly token: string;
  readonly createdAt: IsoTimestamp;
}

/** How much of its quotas an app uses (APP_QUOTAS are the limits). */
export interface AppUsage {
  /** Records per collection id. */
  readonly records: Readonly<Record<string, number>>;
  readonly dataBytes: number;
  readonly storageKeys: number;
}

/** A whole app. */
export interface App extends AppSummary {
  readonly document: AppDocument;
  /** The share link while published (`visibility: 'link'`), else null. Owners only; others get null. */
  readonly share: AppShare | null;
  /** The signed-in person may change it (the builder, versions, publishing, deleting records). */
  readonly canEdit: boolean;
  readonly usage: AppUsage;
}

/** GET /v1/apps. */
export interface AppListQuery {
  /** Default `mine`. */
  readonly scope?: AppScope;
  /** Only apps of this kind (a client with code apps off asks for `blocks`). Absent: every kind. */
  readonly kind?: AppKind;
}

/** What GET /v1/apps answers: every app of the scope, last changed first (not paged: a person has few). */
export interface AppList {
  readonly items: readonly AppSummary[];
}

/** How a share link reaches an app: GET /v1/apps/:appId?share=… (and its records). */
export interface AppAccessQuery {
  readonly share?: string;
}

/** POST /v1/apps. */
export interface CreateAppRequest {
  readonly title: string;
  readonly description?: string;
  readonly document: AppDocument;
}

/** PATCH /v1/apps/:appId. Omitted fields stay; `version` is the one the change was made from (else `conflict`). */
export interface UpdateAppRequest {
  readonly title?: string;
  readonly description?: string;
  readonly document?: AppDocument;
  readonly version: number;
}

export interface DeleteAppResult {
  readonly id: Id;
}

/** One version of an app (`listAppVersions`), without its document. */
export interface AppVersionSummary {
  readonly version: number;
  readonly createdAt: IsoTimestamp;
  readonly author: AppAuthor;
  /** What changed ("Added a chart"); empty when nothing was said. */
  readonly summary: string;
  /** Set on a version that restored an older one. */
  readonly restoredFrom?: number;
}

export interface AppVersionList {
  readonly appId: Id;
  /** Newest first. */
  readonly items: readonly AppVersionSummary[];
}

/** One record of a collection. Values are by field id (a field without a value is absent or null). */
export interface AppDataRecord {
  readonly id: Id;
  readonly values: Readonly<Record<string, AppFieldValue>>;
  readonly createdAt: IsoTimestamp;
}

/** GET …/collections/:collectionId/records: every record, oldest first (bounded by the quota, not paged). */
export interface AppRecordList {
  readonly collectionId: string;
  readonly items: readonly AppDataRecord[];
}

/** POST …/records: the values by field id; the server checks them against the collection (`validation`). */
export interface CreateAppRecordRequest {
  readonly values: Readonly<Record<string, AppFieldValue>>;
}

export interface DeleteAppRecordResult {
  readonly id: Id;
}

/** DELETE …/records: how many records the collection had. */
export interface ClearAppCollectionResult {
  readonly collectionId: string;
  readonly deleted: number;
}

/** POST /v1/apps/:appId/publish. */
export interface PublishAppRequest {
  readonly visibility: 'link';
}

/** A code app's storage: every key and its value (GET), bounded by APP_QUOTAS. */
export interface AppStorage {
  readonly appId: Id;
  readonly entries: Readonly<Record<string, string>>;
}

/** PUT /v1/apps/:appId/storage/:key: the new value, or null to delete the key. */
export interface SetAppStorageRequest {
  readonly value: string | null;
}

/** POST /v1/apps/:appId/ask: a code app's question to the assistant (permission `ai`). */
export interface AskAppAssistantRequest {
  readonly prompt: string;
}

/** The assistant's answer (plain text; one turn, no conversation is created). */
export interface AskAppAssistantResult {
  readonly text: string;
}

/** POST /v1/apps/:appId/fetch: a GET the backend proxy makes for a code app, to an allowed origin only. */
export interface AppProxyFetchRequest {
  readonly url: string;
}

/** What the proxy answered: text bodies only, capped by the server. */
export interface AppProxyFetchResult {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
}

export { collectionsOf } from '@cuckcode/ui/internal/contract/app-collections.ts';

// @gen:types

export const appsApi = defineApi({
  endpoints: {
    listApps: endpoint.get('/v1/apps').query<AppListQuery>().returns<AppList>(),
    getApp: endpoint.get('/v1/apps/:appId').query<AppAccessQuery>().returns<App>(),
    createApp: endpoint.post('/v1/apps').body<CreateAppRequest>().returns<App>(),
    updateApp: endpoint.patch('/v1/apps/:appId').body<UpdateAppRequest>().returns<App>(),
    deleteApp: endpoint.delete('/v1/apps/:appId').returns<DeleteAppResult>(),
    listAppVersions: endpoint.get('/v1/apps/:appId/versions').returns<AppVersionList>(),
    /** Writes the document of `version` as a new version (a rollback that keeps the history). */
    restoreAppVersion: endpoint.post('/v1/apps/:appId/versions/:version/restore').returns<App>(),
    listAppRecords: endpoint
      .get('/v1/apps/:appId/collections/:collectionId/records')
      .query<AppAccessQuery>()
      .returns<AppRecordList>(),
    createAppRecord: endpoint
      .post('/v1/apps/:appId/collections/:collectionId/records')
      .query<AppAccessQuery>()
      .body<CreateAppRecordRequest>()
      .returns<AppDataRecord>(),
    deleteAppRecord: endpoint
      .delete('/v1/apps/:appId/collections/:collectionId/records/:recordId')
      .returns<DeleteAppRecordResult>(),
    clearAppCollection: endpoint
      .delete('/v1/apps/:appId/collections/:collectionId/records')
      .returns<ClearAppCollectionResult>(),
    publishApp: endpoint.post('/v1/apps/:appId/publish').body<PublishAppRequest>().returns<App>(),
    unpublishApp: endpoint.delete('/v1/apps/:appId/publish').returns<App>(),
    getAppStorage: endpoint.get('/v1/apps/:appId/storage').returns<AppStorage>(),
    setAppStorageItem: endpoint.put('/v1/apps/:appId/storage/:key').body<SetAppStorageRequest>().returns<AppStorage>(),
    askAppAssistant: endpoint
      .post('/v1/apps/:appId/ask')
      .body<AskAppAssistantRequest>()
      .returns<AskAppAssistantResult>(),
    proxyAppFetch: endpoint.post('/v1/apps/:appId/fetch').body<AppProxyFetchRequest>().returns<AppProxyFetchResult>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listApps: (query: AppListQuery = {}, options?: RequestOptions) => request('listApps', { query }, options),
    getApp: (appId: Id, query: AppAccessQuery = {}, options?: RequestOptions) =>
      request('getApp', { path: { appId }, query }, options),
    createApp: (body: CreateAppRequest, options?: RequestOptions) => request('createApp', { body }, options),
    updateApp: (appId: Id, body: UpdateAppRequest, options?: RequestOptions) =>
      request('updateApp', { path: { appId }, body }, options),
    deleteApp: (appId: Id, options?: RequestOptions) => request('deleteApp', { path: { appId } }, options),
    listAppVersions: (appId: Id, options?: RequestOptions) => request('listAppVersions', { path: { appId } }, options),
    restoreAppVersion: (appId: Id, version: number, options?: RequestOptions) =>
      request('restoreAppVersion', { path: { appId, version: String(version) } }, options),
    listAppRecords: (appId: Id, collectionId: string, query: AppAccessQuery = {}, options?: RequestOptions) =>
      request('listAppRecords', { path: { appId, collectionId }, query }, options),
    createAppRecord: (
      appId: Id,
      collectionId: string,
      body: CreateAppRecordRequest,
      query: AppAccessQuery = {},
      options?: RequestOptions,
    ) => request('createAppRecord', { path: { appId, collectionId }, query, body }, options),
    deleteAppRecord: (appId: Id, collectionId: string, recordId: Id, options?: RequestOptions) =>
      request('deleteAppRecord', { path: { appId, collectionId, recordId } }, options),
    clearAppCollection: (appId: Id, collectionId: string, options?: RequestOptions) =>
      request('clearAppCollection', { path: { appId, collectionId } }, options),
    publishApp: (appId: Id, options?: RequestOptions) =>
      request('publishApp', { path: { appId }, body: { visibility: 'link' } }, options),
    unpublishApp: (appId: Id, options?: RequestOptions) => request('unpublishApp', { path: { appId } }, options),
    getAppStorage: (appId: Id, options?: RequestOptions) => request('getAppStorage', { path: { appId } }, options),
    setAppStorageItem: (appId: Id, key: string, body: SetAppStorageRequest, options?: RequestOptions) =>
      request('setAppStorageItem', { path: { appId, key }, body }, options),
    askAppAssistant: (appId: Id, body: AskAppAssistantRequest, options?: RequestOptions) =>
      request('askAppAssistant', { path: { appId }, body }, options),
    proxyAppFetch: (appId: Id, body: AppProxyFetchRequest, options?: RequestOptions) =>
      request('proxyAppFetch', { path: { appId }, body }, options),
    // @gen:client
  }),
});
