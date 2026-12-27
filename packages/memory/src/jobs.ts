/**
 * The background half (A1b.4, A1b.6, A1b.8): one dispatcher for the engine's four job kinds. The host's jobs port
 * (the old hosted database queue in the old hosted build, an in-process scheduler over SQLite in local mode) calls `runJob` when one is due.
 * `extract` needs the host's source loader (only the host can read a conversation or a session).
 */
import { consolidate, mergeDuplicates, type ConsolidationReport } from './consolidate.ts';
import { runEmbedJob } from './embed.ts';
import type { EngineDeps } from './engine.ts';
import { anchorOf, extractFrom, type SourceContent } from './extract.ts';
import { refreshProfile } from './profile.ts';
import type { LearningSource, MemoryCaller, MemoryJob } from './ports.ts';

export interface JobEnvironment {
  /** Loads a source's content (called only for a source the exclusion port allows) and the person it belongs to. */
  readonly load: (
    source: LearningSource,
  ) => Promise<{ readonly content: SourceContent; readonly caller: MemoryCaller }>;
}

export type JobOutcome =
  | { readonly kind: 'extract'; readonly skipped: string | null; readonly report: ConsolidationReport | null }
  | { readonly kind: 'consolidate'; readonly merged: number }
  | { readonly kind: 'embed'; readonly result: 'embedded' | 'skipped' }
  | { readonly kind: 'profile'; readonly rewritten: boolean };

export async function runJob(
  deps: EngineDeps,
  env: JobEnvironment,
  job: MemoryJob,
  signal?: AbortSignal,
): Promise<JobOutcome> {
  switch (job.kind) {
    case 'extract': {
      const box: { loaded: Awaited<ReturnType<JobEnvironment['load']>> | null } = { loaded: null };
      const extraction = await extractFrom(
        deps,
        job.source,
        async () => {
          box.loaded = await env.load(job.source);
          return box.loaded.content;
        },
        signal,
      );
      if (extraction.skipped !== null || box.loaded === null)
        return { kind: 'extract', skipped: extraction.skipped, report: null };
      const { content, caller } = box.loaded;
      const proposals = extraction.proposals.flatMap((proposal) => {
        const anchor = anchorOf(content, proposal);
        if (anchor === null) return [];
        // A project note learned from paths takes the area those paths are in (the host's `content.area`).
        const area = anchor.kind === 'project' ? (content.area ?? null) : null;
        return [{ proposal: area === null ? proposal : { ...proposal, area }, anchor }];
      });
      const report = await consolidate(deps, { caller, source: job.source, proposals, sourceId: job.source.id });
      return { kind: 'extract', skipped: null, report };
    }
    case 'consolidate':
      return { kind: 'consolidate', merged: await mergeDuplicates(deps, job.anchor) };
    case 'embed':
      return { kind: 'embed', result: await runEmbedJob(deps, job.memoryId) };
    case 'profile':
      return { kind: 'profile', rewritten: (await refreshProfile(deps, job.anchor, job.area ?? null)).rewritten };
  }
}
