/**
 * The mock server's apps: each app's current document and every version it has had, its share link, its data
 * (records per collection, a code app's key-value storage) and who may see and change it. Shared by the apps
 * fragment (./apps.ts, which seeds it and serves the apps endpoints) and the chat's app replies
 * (./app-replies.ts), which create apps as a reply streams. It holds no data of its own: seeds come from
 * src/mocks/apps.mock.ts.
 */
import {
  APP_QUOTAS,
  collectionsOf,
  type App,
  type AppAuthor,
  type AppDataRecord,
  type AppDocument,
  type AppSummary,
  type AppVersionSummary,
  type Id,
} from '../../contract/index.ts';
import type { SeedApp } from '../../../mocks/apps.mock.ts';

interface StoredVersion {
  readonly version: number;
  readonly title: string;
  readonly description: string;
  readonly document: AppDocument;
  readonly createdAt: string;
  readonly author: AppAuthor;
  readonly summary: string;
  readonly restoredFrom?: number;
}

/** One hosted app, as the store keeps it (mutable: the store is the server's memory). */
export interface StoredApp {
  readonly id: Id;
  title: string;
  description: string;
  document: AppDocument;
  readonly ownerId: Id;
  readonly ownerName: string;
  readonly sharedWithMe: boolean;
  share: { readonly token: string; readonly createdAt: string } | null;
  version: number;
  readonly createdAt: string;
  updatedAt: string;
  readonly records: Map<string, AppDataRecord[]>;
  readonly storage: Map<string, string>;
  readonly history: StoredVersion[];
}

/** What a new version says about itself. */
export interface VersionNote {
  readonly author: AppAuthor;
  readonly summary: string;
  readonly restoredFrom?: number;
}

export class AppStore {
  readonly #apps = new Map<Id, StoredApp>();
  readonly #viewerId: Id;

  /** `viewerId`: the signed-in person (owner of "mine", the one others shared apps with). */
  constructor(viewerId: Id) {
    this.#viewerId = viewerId;
  }

  seed(apps: readonly SeedApp[]): void {
    for (const seed of apps) {
      const stored: StoredApp = {
        id: seed.id,
        title: seed.title,
        description: seed.description,
        document: seed.document,
        ownerId: seed.ownerId,
        ownerName: seed.ownerName,
        sharedWithMe: seed.sharedWithMe,
        share: seed.shareToken === null ? null : { token: seed.shareToken, createdAt: seed.updatedAt },
        version: seed.version,
        createdAt: seed.createdAt,
        updatedAt: seed.updatedAt,
        records: new Map(Object.entries(seed.records).map(([id, records]) => [id, [...records]])),
        storage: new Map(Object.entries(seed.storage)),
        history: [
          {
            version: seed.version,
            title: seed.title,
            description: seed.description,
            document: seed.document,
            createdAt: seed.updatedAt,
            author: 'user',
            summary: '',
          },
        ],
      };
      this.#apps.set(stored.id, stored);
    }
  }

  /** A new app owned by the signed-in person (version 1). */
  create(
    input: { readonly id: Id; readonly title: string; readonly description: string; readonly document: AppDocument },
    now: string,
    note: VersionNote,
  ): StoredApp {
    const stored: StoredApp = {
      ...input,
      ownerId: this.#viewerId,
      ownerName: '',
      sharedWithMe: false,
      share: null,
      version: 1,
      createdAt: now,
      updatedAt: now,
      records: new Map(),
      storage: new Map(),
      history: [],
    };
    stored.history.push(this.#snapshot(stored, now, note));
    this.#apps.set(stored.id, stored);
    return stored;
  }

  /** Writes a change as a new version (the caller checked access and the version). */
  change(
    app: StoredApp,
    patch: { readonly title?: string; readonly description?: string; readonly document?: AppDocument },
    now: string,
    note: VersionNote,
  ): StoredApp {
    if (patch.title !== undefined) app.title = patch.title;
    if (patch.description !== undefined) app.description = patch.description;
    if (patch.document !== undefined) app.document = patch.document;
    app.version += 1;
    app.updatedAt = now;
    app.history.push(this.#snapshot(app, now, note));
    // A collection the new document no longer declares loses its records (a real server may keep them a while).
    const declared = new Set(collectionsOf(app.document).map((collection) => collection.id));
    for (const id of [...app.records.keys()]) if (!declared.has(id)) app.records.delete(id);
    return app;
  }

  #snapshot(app: StoredApp, now: string, note: VersionNote): StoredVersion {
    return {
      version: app.version,
      title: app.title,
      description: app.description,
      document: app.document,
      createdAt: now,
      author: note.author,
      summary: note.summary,
      ...(note.restoredFrom === undefined ? {} : { restoredFrom: note.restoredFrom }),
    };
  }

  get(appId: Id): StoredApp | undefined {
    return this.#apps.get(appId);
  }

  delete(appId: Id): void {
    this.#apps.delete(appId);
  }

  values(): IterableIterator<StoredApp> {
    return this.#apps.values();
  }

  isOwner(app: StoredApp): boolean {
    return app.ownerId === this.#viewerId;
  }

  /** The signed-in person may open it: theirs, shared with them, or reached with its live share token. */
  canSee(app: StoredApp, shareToken?: string): boolean {
    return (
      this.isOwner(app) ||
      app.sharedWithMe ||
      (shareToken !== undefined && app.share !== null && app.share.token === shareToken)
    );
  }

  version(app: StoredApp, version: number): StoredVersion | undefined {
    return app.history.find((entry) => entry.version === version);
  }

  /** Every version, newest first. */
  history(app: StoredApp): AppVersionSummary[] {
    return [...app.history].reverse().map((entry) => ({
      version: entry.version,
      createdAt: entry.createdAt,
      author: entry.author,
      summary: entry.summary,
      ...(entry.restoredFrom === undefined ? {} : { restoredFrom: entry.restoredFrom }),
    }));
  }

  /** Bytes of the app's data as JSON (records and storage): what APP_QUOTAS.dataBytes caps. */
  dataBytes(app: StoredApp): number {
    return JSON.stringify([...app.records.values()]).length + JSON.stringify([...app.storage]).length;
  }

  summary(app: StoredApp, ownerName: string): AppSummary {
    return {
      id: app.id,
      title: app.title,
      description: app.description,
      kind: app.document.kind,
      owner: { id: app.ownerId, displayName: app.ownerName === '' ? ownerName : app.ownerName },
      visibility: app.share === null ? 'private' : 'link',
      version: app.version,
      createdAt: app.createdAt,
      updatedAt: app.updatedAt,
    };
  }

  /** The app as the signed-in person sees it (`ownerName`: the name of an app this session created). */
  view(app: StoredApp, ownerName: string): App {
    const owner = this.isOwner(app);
    return {
      ...this.summary(app, ownerName),
      document: app.document,
      share: owner && app.share !== null ? { token: app.share.token, createdAt: app.share.createdAt } : null,
      canEdit: owner,
      usage: {
        records: Object.fromEntries([...app.records].map(([id, records]) => [id, records.length])),
        dataBytes: this.dataBytes(app),
        storageKeys: app.storage.size,
      },
    };
  }

  /** Room for `extraBytes` more data, within APP_QUOTAS.dataBytes. */
  fits(app: StoredApp, extraBytes: number): boolean {
    return this.dataBytes(app) + extraBytes <= APP_QUOTAS.dataBytes;
  }
}
