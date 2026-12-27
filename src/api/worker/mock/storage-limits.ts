/**
 * The storage limits' mock fragment (src/api/contract/storage-limits.ts): serves src/mocks/storage-limits.mock.ts and
 * keeps each change. A limit is positive whole bytes or none; usage is fixed (the mock measures no folders).
 */
import type {
  StorageSubjectKind,
  StorageSubjectUsage,
  UploadLimits,
  UploadLimitValues,
  storageLimitsApi,
} from '../../contract/index.ts';
import {
  UPLOAD_LIMITS,
  createStorageLimitsMocks,
  STORAGE_LIMIT_ERRORS,
  STORAGE_SUBJECTS,
} from '../../../mocks/storage-limits.mock.ts';
import { ApiFailure } from '../../errors.ts';
import type { MockFeature, MockFragment } from './context.ts';

export const createStorageLimitsMock: MockFeature<typeof storageLimitsApi> = (mock) => {
  const data = mock.data.endpoints;
  const subjects = new Map<string, StorageSubjectUsage>(
    STORAGE_SUBJECTS.map((subject) => [`${subject.kind}:${subject.id}`, subject]),
  );
  const subjectOr404 = (kind: string, id: string): StorageSubjectUsage => {
    const subject = subjects.get(`${kind}:${id}`);
    if (subject === undefined) throw new ApiFailure(STORAGE_LIMIT_ERRORS.noSubject.error);
    return subject;
  };
  let uploadLimits: UploadLimits = UPLOAD_LIMITS;
  const byName = (a: { readonly name: string }, b: { readonly name: string }) => a.name.localeCompare(b.name);
  const found = (text: string | undefined, name: string) =>
    text === undefined || name.toLowerCase().includes(text.toLowerCase());
  return {
    listStorageLimits: ({ query }, ctx) =>
      mock.query(
        'listStorageLimits',
        query.kind,
        { kind: query.kind, q: query.q },
        ctx,
        data.listStorageLimits,
        (mode) => {
          const kind: StorageSubjectKind = query.kind;
          if (mode === 'empty') return { ...data.listStorageLimits.empty, kind };
          return {
            kind,
            subjects: [...subjects.values()]
              .filter((subject) => subject.kind === kind && found(query.q, subject.name))
              .sort(byName),
            defaultLimitBytes: data.listStorageLimits.populated.defaultLimitBytes,
          };
        },
      ),
    setStorageLimit: ({ path, body }, ctx) =>
      mock.mutation('setStorageLimit', null, ctx, data.setStorageLimit, () => {
        const next: StorageSubjectUsage = {
          ...subjectOr404(path.kind, path.subjectId),
          limitBytes: body.limitBytes,
          limitSource: 'set',
        };
        subjects.set(`${next.kind}:${next.id}`, next);
        return next;
      }),
    clearStorageLimit: ({ path }, ctx) =>
      mock.mutation('clearStorageLimit', null, ctx, data.clearStorageLimit, () => {
        const next: StorageSubjectUsage = {
          ...subjectOr404(path.kind, path.subjectId),
          limitBytes: data.listStorageLimits.populated.defaultLimitBytes,
          limitSource: 'default',
        };
        subjects.set(`${next.kind}:${next.id}`, next);
        return next;
      }),
    getUploadLimits: (_input, ctx) =>
      mock.query('getUploadLimits', undefined, {}, ctx, data.getUploadLimits, () => uploadLimits),
    setUploadLimits: ({ body }, ctx) =>
      mock.mutation('setUploadLimits', null, ctx, data.setUploadLimits, () => {
        const changed = Object.entries(body) as [keyof UploadLimitValues, number | null][];
        const set = Object.fromEntries([
          ...Object.entries(uploadLimits.set).filter(([key]) => !changed.some(([name]) => name === key)),
          ...changed.filter(([, value]) => value !== null),
        ]) as Partial<UploadLimitValues>;
        uploadLimits = { ...uploadLimits, set, effective: { ...uploadLimits.defaults, ...set } };
        return uploadLimits;
      }),
    // @gen:handlers
  };
};

/** The storage limits' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const storageLimitsMockFragment: MockFragment<typeof storageLimitsApi> = {
  data: createStorageLimitsMocks,
  handlers: createStorageLimitsMock,
};
