/**
 * What the engine's steps share: the host plus the optional collaborators. One object so a job handler, a tool and a
 * test pass the same thing, and so a step can be unit-tested with a scripted model and an in-memory store.
 */
import type { ExtractorModel, MemoryAdminPort, ProfileStorePort } from './engine-ports.ts';
import type { MemoryCaller, MemoryHost } from './ports.ts';

export interface EngineDeps {
  readonly host: MemoryHost;
  /** Confidence below this parks a memory in the review queue (default 0.6). */
  readonly reviewThreshold: number;
  /** The extractor / summariser model; null: extraction is skipped and consolidation is deterministic only. */
  readonly model: ExtractorModel | null;
  readonly profiles: ProfileStorePort | null;
  readonly admin: MemoryAdminPort | null;
  /** The caller background jobs run as: it sees every anchor of the organization (admin scope), never a person. */
  readonly system: MemoryCaller;
  /** A fresh id for an AI run (provenance of the revisions a job writes). */
  readonly runId: () => string;
}
