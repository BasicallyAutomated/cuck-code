/**
 * Writing memories (A1b.1): the validation every write passes and the operations the engine and the tools share.
 * Revisions and the supersession pointers are the STORE's job (one transaction with the change); this layer decides
 * WHAT to write: framed text, a status from the confidence threshold, a correction as a supersession.
 */
import type { MemoryCaller, MemoryHost } from './ports.ts';
import { clamp01, normalizeText } from './text.ts';
import type { Anchor, Memory, MemoryDraft, MemoryKind, Provenance, RevisionActor, SourceKind } from './types.ts';
import { MEMORY_KINDS } from './types.ts';

/** A note, not an essay: the design caps a memory at a short paragraph. */
export const MAX_MEMORY_CHARS = 500;
/** Below this confidence a memory waits in the review queue (A1b.5). */
export const DEFAULT_REVIEW_THRESHOLD = 0.6;

export class MemoryRefusal extends Error {
  readonly reason: 'invalid' | 'forbidden' | 'not-found' | 'excluded';

  constructor(reason: 'invalid' | 'forbidden' | 'not-found' | 'excluded', message: string) {
    super(message);
    this.name = 'MemoryRefusal';
    this.reason = reason;
  }
}

/**
 * A memory area as it is stored: a root-relative POSIX folder (`plugins/tabletop`), or null for the whole project.
 * Normalises `./a/b/` and `a//b` to `a/b`; refuses an absolute path, a backslash, a `.` or `..` segment, or an empty
 * one. Returns null for null, undefined or a path naming the root (`''`, `.`, `./`).
 */
export function normalizeMemoryArea(area: string | null | undefined): string | null {
  if (area === null || area === undefined) return null;
  if (area.includes('\\') || area.startsWith('/') || /^[A-Za-z]:/.test(area)) {
    throw new MemoryRefusal('invalid', 'A memory area is a folder relative to the project root.');
  }
  const segments = area.split('/').filter((segment, i) => segment.length > 0 && !(i === 0 && segment === '.'));
  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw new MemoryRefusal('invalid', 'A memory area cannot climb out of the project.');
  }
  return segments.length === 0 ? null : segments.join('/');
}

export function validateDraft(draft: MemoryDraft): MemoryDraft {
  const text = draft.text.replace(/\s+/g, ' ').trim();
  if (text.length === 0) throw new MemoryRefusal('invalid', 'A memory needs some text.');
  if (text.length > MAX_MEMORY_CHARS)
    throw new MemoryRefusal('invalid', `A memory is at most ${String(MAX_MEMORY_CHARS)} characters.`);
  if (!MEMORY_KINDS.includes(draft.kind)) throw new MemoryRefusal('invalid', 'Unknown memory kind.');
  if (draft.kind === 'tool' && (draft.toolName === null || draft.toolName.length === 0)) {
    throw new MemoryRefusal('invalid', 'A tool memory names its tool.');
  }
  if (draft.kind !== 'tool' && draft.toolName !== null)
    throw new MemoryRefusal('invalid', 'Only a tool memory names a tool.');
  if (draft.anchor.id.length === 0) throw new MemoryRefusal('invalid', 'A memory needs an anchor.');
  const area = normalizeMemoryArea(draft.area);
  if (area !== null && draft.anchor.kind !== 'project')
    throw new MemoryRefusal('invalid', 'Only a project memory names an area.');
  return {
    ...draft,
    text,
    area,
    provenance: { ...draft.provenance, confidence: clamp01(draft.provenance.confidence) },
  };
}

export function statusFor(confidence: number, threshold: number): 'review' | 'published' {
  return confidence < threshold ? 'review' : 'published';
}

/**
 * File, web and tool content becomes a memory only as a SUMMARISED, ATTRIBUTED fact, never verbatim text (design:
 * "Stored instructions stay neutralised"). The summary is capped, flattened to one line, stripped of markup and
 * stamped with its source, so what reaches a prompt later reads as a quoted note.
 */
export function neutralise(text: string, sourceKind: SourceKind, sourceLabel: string): string {
  const flat = text
    .replace(/<[^>]*>/g, ' ')
    .replace(/[`#*>]+/g, ' ')
    // Markdown's `_emphasis_` goes; an identifier's underscores stay (a lesson names `run_on_machine` as it is).
    .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (sourceKind === 'person' || sourceKind === 'model') return flat;
  const attribution = `According to ${sourceKind === 'web-page' ? 'a web page' : sourceKind === 'file' ? 'a file' : 'a tool result'} (${sourceLabel}): `;
  if (flat.toLowerCase().startsWith('according to')) return flat.slice(0, MAX_MEMORY_CHARS);
  return (attribution + flat).slice(0, MAX_MEMORY_CHARS);
}

export function provenanceFor(
  caller: MemoryCaller,
  sourceId: string | null,
  sourceKind: SourceKind,
  confidence: number,
): Provenance {
  return { personId: caller.personId, sourceId, sourceKind, confidence };
}

export function actorFor(caller: MemoryCaller, runId: string | null): RevisionActor {
  if (caller.personId !== null && runId === null) return { kind: 'person', personId: caller.personId };
  if (runId !== null) return { kind: 'ai', runId };
  return { kind: 'system', reason: 'no caller' };
}

export interface WriteOptions {
  readonly threshold?: number;
}

/** Creates a memory after the visibility port agrees the caller may write at that anchor. */
export async function createMemory(
  host: MemoryHost,
  caller: MemoryCaller,
  draft: MemoryDraft,
  actor: RevisionActor,
  options: WriteOptions = {},
): Promise<Memory> {
  const valid = validateDraft(draft);
  if (caller.impersonating) throw new MemoryRefusal('forbidden', 'Nothing is remembered while impersonating.');
  if (!(await host.visibility.canWrite(caller, valid.anchor, valid.categoryId))) {
    throw new MemoryRefusal('forbidden', 'You cannot write a memory there.');
  }
  const status = valid.status ?? statusFor(valid.provenance.confidence, options.threshold ?? DEFAULT_REVIEW_THRESHOLD);
  return host.storage.create({ ...valid, status }, actor);
}

/** A correction supersedes: the old memory keeps its history, the new one starts now. Returns the new memory. */
export async function correctMemory(
  host: MemoryHost,
  caller: MemoryCaller,
  oldId: string,
  newText: string,
  actor: RevisionActor,
  runId: string | null = null,
): Promise<Memory> {
  const filter = await host.visibility.filterFor(caller);
  const old = await host.storage.get(oldId, filter);
  if (old === null || old.status === 'superseded' || old.status === 'forgotten') {
    throw new MemoryRefusal('not-found', 'That memory does not exist (or is already replaced).');
  }
  if (caller.impersonating || !(await host.visibility.canWrite(caller, old.anchor, old.categoryId))) {
    throw new MemoryRefusal('forbidden', 'You cannot correct that memory.');
  }
  const draft = validateDraft({
    anchor: old.anchor,
    kind: old.kind,
    categoryId: old.categoryId,
    text: newText,
    // A correction is about the same part of the project.
    area: old.area,
    provenance: { personId: caller.personId, sourceId: runId, sourceKind: 'person', confidence: 1 },
    toolName: old.toolName,
    status: 'published',
    // A pinned note stays pinned through a correction: the person asked to keep THIS subject in mind.
    ...(old.pinned === true ? { pinned: true } : {}),
  });
  const fresh = await host.storage.create(draft, actor);
  await host.storage.supersede(old.id, fresh.id, actor, 'supersede');
  return fresh;
}

export async function forgetMemory(
  host: MemoryHost,
  caller: MemoryCaller,
  id: string,
  actor: RevisionActor,
): Promise<Memory> {
  const filter = await host.visibility.filterFor(caller);
  const memory = await host.storage.get(id, filter);
  if (memory === null) throw new MemoryRefusal('not-found', 'That memory does not exist.');
  if (caller.impersonating || !(await host.visibility.canWrite(caller, memory.anchor, memory.categoryId))) {
    throw new MemoryRefusal('forbidden', 'You cannot forget that memory.');
  }
  return host.storage.update(id, { status: 'forgotten' }, actor);
}

export async function editMemory(
  host: MemoryHost,
  caller: MemoryCaller,
  id: string,
  change: {
    readonly text?: string;
    readonly kind?: MemoryKind;
    readonly categoryId?: string | null;
    readonly anchor?: Anchor;
    /** Re-scopes the note to another area of its project (null: the whole project). */
    readonly area?: string | null;
  },
  actor: RevisionActor,
): Promise<Memory> {
  const filter = await host.visibility.filterFor(caller);
  const memory = await host.storage.get(id, filter);
  if (memory === null) throw new MemoryRefusal('not-found', 'That memory does not exist.');
  const target = change.anchor ?? memory.anchor;
  if (
    caller.impersonating ||
    !(await host.visibility.canWrite(caller, memory.anchor, memory.categoryId)) ||
    !(await host.visibility.canWrite(caller, target, change.categoryId ?? memory.categoryId))
  ) {
    throw new MemoryRefusal('forbidden', 'You cannot edit that memory.');
  }
  const next = validateDraft({
    anchor: target,
    kind: change.kind ?? memory.kind,
    categoryId: change.categoryId === undefined ? memory.categoryId : change.categoryId,
    text: change.text ?? memory.text,
    // Moving a note off a project drops its area unless the change names one (validateDraft refuses the mix).
    area:
      change.area !== undefined
        ? change.area
        : target.kind === 'project' && target.id === memory.anchor.id
          ? memory.area
          : null,
    provenance: memory.provenance,
    toolName: (change.kind ?? memory.kind) === 'tool' ? memory.toolName : null,
  });
  const patch: { text?: string; kind?: MemoryKind; categoryId?: string | null; anchor?: Anchor; area?: string | null } =
    {};
  if (change.text !== undefined) patch.text = next.text;
  if (change.kind !== undefined) patch.kind = next.kind;
  if (change.categoryId !== undefined) patch.categoryId = next.categoryId;
  if (change.anchor !== undefined) patch.anchor = next.anchor;
  const nextArea = next.area ?? null;
  if (change.area !== undefined || nextArea !== memory.area) patch.area = nextArea;
  return host.storage.update(id, patch, actor);
}

/**
 * Pins or unpins a published note (the person asked to always keep it in mind, or no longer). Only a note the
 * caller may write at; a note in review or in history cannot be pinned (it never reaches a turn).
 */
export async function pinMemory(
  host: MemoryHost,
  caller: MemoryCaller,
  id: string,
  pinned: boolean,
  actor: RevisionActor,
): Promise<Memory> {
  const filter = await host.visibility.filterFor(caller);
  const memory = await host.storage.get(id, filter);
  if (memory === null) throw new MemoryRefusal('not-found', 'That memory does not exist.');
  if (caller.impersonating || !(await host.visibility.canWrite(caller, memory.anchor, memory.categoryId))) {
    throw new MemoryRefusal('forbidden', 'You cannot pin that memory.');
  }
  if (pinned && memory.status !== 'published')
    throw new MemoryRefusal('invalid', 'Only a published note can be pinned.');
  if ((memory.pinned === true) === pinned) return memory;
  return host.storage.update(id, { pinned }, actor);
}

/** Same note, said again: used by consolidation to spot a duplicate without a model. */
export function sameNote(a: string, b: string): boolean {
  return normalizeText(a) === normalizeText(b);
}
