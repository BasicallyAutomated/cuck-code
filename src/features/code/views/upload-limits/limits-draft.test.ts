/** The Uploads and imports form's numbers: shown in GB / hours, saved in bytes / seconds, "No limit" as 0. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { amountOf, draftOf, requestOf } from './limits-draft.ts';

const GB = 1024 ** 3;
const DEFAULTS = {
  uploadMaxBytes: 99 * GB,
  storageQuotaBytes: 0,
  importMaxBytes: 99 * GB,
  importMaxFiles: 2_000_000,
  importDeadlineSeconds: 86_400,
};

describe('the upload limits form', () => {
  it('shows the defaults in GB and hours, with no limit ticked for 0', () => {
    const draft = draftOf(DEFAULTS);
    expect(draft.uploadMaxBytes).toEqual({ amount: 99, noLimit: false });
    expect(draft.storageQuotaBytes).toEqual({ amount: null, noLimit: true });
    expect(draft.importDeadlineSeconds).toEqual({ amount: 24, noLimit: false });
    expect(amountOf('uploadMaxBytes', 99 * GB)).toBe(99);
  });

  it('saves what it shows: the defaults round-trip exactly', () => {
    expect(requestOf(draftOf(DEFAULTS))).toEqual(DEFAULTS);
  });

  it('cannot save an empty or non-positive field', () => {
    const draft = draftOf(DEFAULTS);
    expect(requestOf({ ...draft, uploadMaxBytes: { amount: null, noLimit: false } })).toBeNull();
    expect(requestOf({ ...draft, importMaxFiles: { amount: 0, noLimit: false } })).toBeNull();
  });

  it('for any whole number of GB, hours and files: saved, then shown, it reads back the same', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 8000 }),
        fc.integer({ min: 1, max: 10_000_000 }),
        fc.boolean(),
        (gb, hours, files, none) => {
          const values = {
            uploadMaxBytes: gb * GB,
            storageQuotaBytes: none ? 0 : gb * GB,
            importMaxBytes: gb * GB,
            importMaxFiles: files,
            importDeadlineSeconds: hours * 3600,
          };
          expect(requestOf(draftOf(values))).toEqual(values);
        },
      ),
    );
  });
});
