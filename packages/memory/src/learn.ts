/**
 * Exclusion hooks (A1b.3). Every path that may turn a source into memories goes through `learnable` first, and the
 * host's `ExclusionPort` decides: a marked source is never read by the extractor, never summarised, never written
 * (AutoHUB marks private chats, vaulted and content-blocked items, Health, anything said while impersonating).
 * The check runs at the door of extraction AND again at the write (a source can be marked between the two).
 */
import type { ExclusionPort, LearningSource, MemoryCaller } from './ports.ts';

export type Learnable = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export async function learnable(
  exclusions: ExclusionPort,
  source: LearningSource,
  caller?: MemoryCaller,
): Promise<Learnable> {
  if (caller?.impersonating === true) return { ok: false, reason: 'impersonating' };
  const reason = await exclusions.excluded(source);
  return reason === null ? { ok: true } : { ok: false, reason };
}

/** A tiny rule-based exclusion list for hosts without private data of their own (the app's own port). */
export function exclusionList(rules: {
  readonly sourceIds?: ReadonlySet<string>;
  readonly kinds?: ReadonlySet<LearningSource['kind']>;
}): ExclusionPort {
  return {
    excluded(source) {
      if (rules.sourceIds?.has(source.id) === true) return Promise.resolve('marked private');
      if (rules.kinds?.has(source.kind) === true)
        return Promise.resolve(`${source.kind} sources are never learned from`);
      return Promise.resolve(null);
    },
  };
}
