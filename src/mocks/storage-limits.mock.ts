/**
 * Stub data for the storage limits (src/api/contract/storage-limits.ts): two organisations and two people with
 * project folders, one of each with a limit set. Was part of the server admin's mock data until L.11.
 */
import type { StorageLimitList, StorageSubjectUsage, UploadLimits } from '../api/contract/index.ts';
import { apiError } from './errors.ts';
import { MOCK_PERSON } from './person.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;

const NORTHWIND_STORAGE: StorageSubjectUsage = {
  kind: 'org',
  id: 'org-mock-1',
  name: 'Northwind',
  usedBytes: 3 * GIB,
  limitBytes: 10 * GIB,
  limitSource: 'set',
};

export const STORAGE_SUBJECTS: readonly StorageSubjectUsage[] = [
  NORTHWIND_STORAGE,
  { kind: 'org', id: 'org-mock-2', name: 'Studio', usedBytes: 640 * MIB, limitBytes: null, limitSource: 'default' },
  {
    kind: 'person',
    id: MOCK_PERSON.id,
    name: `${MOCK_PERSON.displayName} <${MOCK_PERSON.email}>`,
    usedBytes: 210 * MIB,
    limitBytes: 2 * GIB,
    limitSource: 'set',
  },
  {
    kind: 'person',
    id: 'user-grace',
    name: 'Grace Hopper <grace@example.com>',
    usedBytes: 48 * MIB,
    limitBytes: null,
    limitSource: 'default',
  },
];

const UPLOAD_DEFAULTS = {
  uploadMaxBytes: 99 * GIB,
  storageQuotaBytes: 0,
  importMaxBytes: 99 * GIB,
  importMaxFiles: 2_000_000,
  importDeadlineSeconds: 86_400,
};

export const UPLOAD_LIMITS: UploadLimits = {
  effective: UPLOAD_DEFAULTS,
  defaults: UPLOAD_DEFAULTS,
  set: {},
  canEdit: true,
};

export const STORAGE_LIMIT_ERRORS = {
  noSubject: apiError('not_found', 'That subject does not exist.', 'mock-req-server-subject', false),
};

const limits = (kind: 'org' | 'person', subjects: readonly StorageSubjectUsage[]): StorageLimitList => ({
  kind,
  subjects: subjects.filter((subject) => subject.kind === kind),
  defaultLimitBytes: null,
});

export function createStorageLimitsMocks() {
  return {
    listStorageLimits: {
      populated: limits('org', STORAGE_SUBJECTS),
      empty: limits('org', []),
      error: apiError('unavailable', 'Storage use is temporarily unavailable.', 'mock-req-storage-limits', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<StorageLimitList>,
    setStorageLimit: {
      success: NORTHWIND_STORAGE,
      error: apiError('unavailable', 'The limit could not be saved.', 'mock-req-storage-set', true),
    } satisfies MockMutationVariants<StorageSubjectUsage>,
    clearStorageLimit: {
      success: NORTHWIND_STORAGE,
      error: apiError('unavailable', 'The limit could not be cleared.', 'mock-req-storage-clear', true),
    } satisfies MockMutationVariants<StorageSubjectUsage>,
    getUploadLimits: {
      populated: UPLOAD_LIMITS,
      empty: UPLOAD_LIMITS,
      error: apiError('unavailable', 'The upload limits are temporarily unavailable.', 'mock-req-upload-limits', true),
      loading: { delayMs: 1_200 },
    } satisfies MockVariants<UploadLimits>,
    setUploadLimits: {
      success: UPLOAD_LIMITS,
      error: apiError('unavailable', 'The upload limits could not be saved.', 'mock-req-upload-limits-set', true),
    } satisfies MockMutationVariants<UploadLimits>,
    // @gen:mock-variants
  };
}
