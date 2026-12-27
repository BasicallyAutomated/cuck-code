/**
 * Why an import (or one project of a bulk import) was refused. Each code is a refusal a retry cannot fix, so the job
 * marks the project failed with the message instead of retrying it; anything else thrown is a fault and retried.
 * The message is plain English for the person who started the import, never a secret or another tenant's data.
 */
import type { LicenceClass } from '../../../src/api/contract/index.ts';

export type ImportRefusalCode =
  /** A zip entry escaping the folder, a symlink, a malformed or encrypted archive. */
  | 'unsafe_archive'
  /** A compression ratio past the cap (a zip bomb). */
  | 'archive_bomb'
  /** More entries or bytes than an import may unpack. */
  | 'archive_too_large'
  /** A git URL or a server path that is not allowed (private address, the server itself, outside the roots). */
  | 'source_refused'
  /** The source could not be read (a clone failed, an upload is gone). */
  | 'source_unavailable'
  /** Over the import's budget (files, bytes or time). */
  | 'over_budget'
  /** Over the storage limit of the chosen scope (A1.5): the message names whose. */
  | 'quota_exceeded'
  /** The safety scan found what the organisation's policy blocks (A4b.8): the message names it. */
  | 'safety_blocked';

export class ImportRefusal extends Error {
  readonly code: ImportRefusalCode;
  /**
   * `safety_blocked` by licences alone: the classes that blocked it. The job keeps the project (empty) and its source,
   * so its starter may import it anyway for that project (./anyway.ts).
   */
  readonly licences: readonly LicenceClass[] | null;

  constructor(code: ImportRefusalCode, message: string, licences: readonly LicenceClass[] | null = null) {
    super(message);
    this.name = 'ImportRefusal';
    this.code = code;
    this.licences = licences;
  }
}
