/**
 * The project's knowledge as files (A2.26, A2.27, A2.28): `/init`'s accepted documents under `<data folder>/knowledge/`, the
 * invariants registry (`invariants.json`), the tripwires (`tripwires.json`, each with the text it surfaces) and the
 * manifest a `--refresh` compares against (`manifest.json`). Versioned with the project, read by every surface.
 *
 *  - `applyInit` writes what the person accepted in the review (or their edit of it): a document only where `/init`
 *    may write (never over an instruction file or a file `/init` did not write, never over a person's edit), an
 *    invariant or tripwire as ACCEPTED (the review is the acceptance). Dropped items are not written and not recorded.
 *  - `decide` accepts a proposed invariant or tripwire, or rejects (removes) one.
 *  - `harnessOf` gives the runtime's harness the accepted invariants and the tripwires' text.
 */
import type { HarnessOptions } from '../planning/harness.ts';
import type { ProjectFiles } from '../planning/project-files.ts';
import type { Invariant } from '../invariants/index.ts';
import { validateTripwire } from '../tripwires/index.ts';
import type { Tripwire } from '../types.ts';
import { isInstructionFile } from './generate.ts';
import { projectFolders } from '../project-folders.ts';
import { contentHash } from './hash.ts';
import type { InitItem } from './proposal.ts';

/** The machine-read files in a project's knowledge folder. */
export const knowledgeFiles = (dataFolder: string) => {
  const dir = projectFolders(dataFolder).knowledgeDir;
  return {
    invariants: `${dir}/invariants.json`,
    tripwires: `${dir}/tripwires.json`,
    manifest: `${dir}/manifest.json`,
  } as const;
};

/** A tripwire as the project keeps it: the record, its status, and the text it surfaces (its memory). */
export interface StoredTripwire extends Tripwire {
  readonly title: string;
  readonly status: 'proposed' | 'accepted';
  /** The memory's text when the project keeps it itself (`/init`'s); null when `memoryId` names a shared memory. */
  readonly text: string | null;
}

export interface KnowledgeManifest {
  /** Written file → the content hash `/init` wrote (a different hash on disk means the person edited it). */
  readonly files: Readonly<Record<string, string>>;
  readonly appliedAt: number | null;
  /** Per module, the files and their sizes when `/init` last ran: the stale-brief check compares against it. */
  readonly modules: Readonly<Record<string, ModuleSnapshot>>;
}

export interface ModuleSnapshot {
  readonly files: Readonly<Record<string, number>>;
}

export type InitDecision =
  | { readonly itemId: string; readonly decision: 'accept' }
  | { readonly itemId: string; readonly decision: 'drop' }
  | { readonly itemId: string; readonly decision: 'edit'; readonly content: string };

export interface ApplyReport {
  readonly written: readonly string[];
  readonly invariants: readonly string[];
  readonly tripwires: readonly string[];
  /** Items not applied, each with why (a conflict, an instruction file, an unusable tripwire). */
  readonly skipped: readonly { readonly itemId: string; readonly reason: string }[];
}

const EMPTY_MANIFEST: KnowledgeManifest = { files: {}, appliedAt: null, modules: {} };

async function readJson<T>(files: ProjectFiles, path: string, signal: AbortSignal): Promise<T | null> {
  const text = await files.read(path, signal);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const isInvariant = (value: unknown): value is Invariant =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Invariant).id === 'string' &&
  typeof (value as Invariant).rule === 'object' &&
  ((value as Invariant).status === 'accepted' || (value as Invariant).status === 'proposed');

const isTripwire = (value: unknown): value is StoredTripwire =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as StoredTripwire).id === 'string' &&
  typeof (value as StoredTripwire).trigger === 'object' &&
  ((value as StoredTripwire).status === 'accepted' || (value as StoredTripwire).status === 'proposed');

export function knowledgeStore(files: ProjectFiles, dataFolder: string) {
  const folders = projectFolders(dataFolder);
  const {
    invariants: INVARIANTS_FILE,
    tripwires: TRIPWIRES_FILE,
    manifest: MANIFEST_FILE,
  } = knowledgeFiles(dataFolder);
  async function invariants(projectId: string, signal: AbortSignal): Promise<Invariant[]> {
    const list = (await readJson<unknown[]>(files, INVARIANTS_FILE, signal)) ?? [];
    return (Array.isArray(list) ? list : []).filter(isInvariant).map((item) => ({ ...item, projectId }));
  }
  async function tripwires(projectId: string, signal: AbortSignal): Promise<StoredTripwire[]> {
    const list = (await readJson<unknown[]>(files, TRIPWIRES_FILE, signal)) ?? [];
    return (Array.isArray(list) ? list : []).filter(isTripwire).map((item) => ({ ...item, projectId }));
  }
  async function manifest(signal: AbortSignal): Promise<KnowledgeManifest> {
    const read = await readJson<Partial<KnowledgeManifest>>(files, MANIFEST_FILE, signal);
    return read === null
      ? EMPTY_MANIFEST
      : { files: read.files ?? {}, appliedAt: read.appliedAt ?? null, modules: read.modules ?? {} };
  }

  return {
    invariants,
    /** All tripwires, proposed and accepted (the Knowledge tab). */
    tripwires,
    /** What the runtime matches at the step boundary: accepted ones only. */
    async activeTripwires(projectId: string, signal: AbortSignal): Promise<readonly Tripwire[]> {
      return (await tripwires(projectId, signal)).filter((item) => item.status === 'accepted');
    },
    manifest,

    async decide(
      input: { readonly kind: 'invariant' | 'tripwire'; readonly id: string; readonly decision: 'accept' | 'reject' },
      projectId: string,
      signal: AbortSignal,
    ): Promise<boolean> {
      if (input.kind === 'invariant') {
        const list = await invariants(projectId, signal);
        if (!list.some((item) => item.id === input.id)) return false;
        const next =
          input.decision === 'reject'
            ? list.filter((item) => item.id !== input.id)
            : list.map((item) => (item.id === input.id ? { ...item, status: 'accepted' as const } : item));
        await files.write(INVARIANTS_FILE, json(next), signal);
        return true;
      }
      const list = await tripwires(projectId, signal);
      if (!list.some((item) => item.id === input.id)) return false;
      const next =
        input.decision === 'reject'
          ? list.filter((item) => item.id !== input.id)
          : list.map((item) => (item.id === input.id ? { ...item, status: 'accepted' as const } : item));
      await files.write(TRIPWIRES_FILE, json(next), signal);
      return true;
    },

    async applyInit(
      input: {
        readonly projectId: string;
        readonly items: readonly InitItem[];
        readonly decisions: readonly InitDecision[];
        readonly modules: Readonly<Record<string, ModuleSnapshot>>;
        readonly newId: () => string;
        readonly now: number;
      },
      signal: AbortSignal,
    ): Promise<ApplyReport> {
      const current = await manifest(signal);
      const written: string[] = [];
      const skipped: { itemId: string; reason: string }[] = [];
      const fileHashes: Record<string, string> = { ...current.files };
      const addInvariants: Invariant[] = [];
      const addTripwires: StoredTripwire[] = [];
      for (const decision of input.decisions) {
        if (decision.decision === 'drop') continue;
        const item = input.items.find((candidate) => candidate.id === decision.itemId);
        if (item === undefined) {
          skipped.push({ itemId: decision.itemId, reason: 'no such item in the proposal' });
          continue;
        }
        if (item.kind === 'invariant' && item.invariant !== null) {
          addInvariants.push({
            ...item.invariant,
            id: `inv-${input.newId()}`,
            projectId: input.projectId,
            status: 'accepted',
            createdAt: input.now,
          });
          continue;
        }
        if (item.kind === 'tripwire' && item.tripwire !== null) {
          const text = decision.decision === 'edit' ? decision.content : item.tripwire.memoryText;
          const tripwire: StoredTripwire = {
            id: `tw-${input.newId()}`,
            projectId: input.projectId,
            trigger: item.tripwire.trigger,
            memoryId: `project:${item.id}`,
            createdAt: input.now,
            title: item.title,
            status: 'accepted',
            text,
          };
          const problem = validateTripwire(tripwire);
          if (problem !== null) skipped.push({ itemId: item.id, reason: problem });
          else addTripwires.push(tripwire);
          continue;
        }
        if (item.path === null || item.content === null) {
          skipped.push({ itemId: item.id, reason: 'the item has nothing to write' });
          continue;
        }
        if (item.action === 'conflict' && decision.decision !== 'edit') {
          skipped.push({
            itemId: item.id,
            reason: 'you edited this file since /init wrote it: edit the proposal to apply it',
          });
          continue;
        }
        const existing = await files.read(item.path, signal);
        const ours = current.files[item.path];
        // Never over a file /init did not write, and never over an instruction file someone else wrote.
        if (
          existing !== null &&
          (ours === undefined || (isInstructionFile(item.path, folders) && contentHash(existing) !== ours))
        ) {
          skipped.push({ itemId: item.id, reason: `${item.path} exists and was not written by /init: it is kept` });
          continue;
        }
        if (existing !== null && item.action !== 'conflict' && contentHash(existing) !== ours) {
          skipped.push({ itemId: item.id, reason: `${item.path} was edited since /init wrote it: it is kept` });
          continue;
        }
        const content = decision.decision === 'edit' ? decision.content : item.content;
        await files.write(item.path, content, signal);
        fileHashes[item.path] = contentHash(content);
        written.push(item.path);
      }
      if (addInvariants.length > 0) {
        await files.write(
          INVARIANTS_FILE,
          json([...(await invariants(input.projectId, signal)), ...addInvariants]),
          signal,
        );
      }
      if (addTripwires.length > 0) {
        await files.write(
          TRIPWIRES_FILE,
          json([...(await tripwires(input.projectId, signal)), ...addTripwires]),
          signal,
        );
      }
      const next: KnowledgeManifest = { files: fileHashes, appliedAt: input.now, modules: input.modules };
      await files.write(MANIFEST_FILE, json(next), signal);
      return {
        written,
        invariants: addInvariants.map((item) => item.id),
        tripwires: addTripwires.map((item) => item.id),
        skipped,
      };
    },

    /** The harness pieces the runtime reads from the project's files. */
    harnessOf(): Pick<HarnessOptions, 'invariants' | 'tripwireText'> {
      return {
        invariants: (projectId, signal) => invariants(projectId, signal),
        async tripwireText(tripwire, session, signal) {
          const found = (await tripwires(session.projectId, signal)).find((item) => item.id === tripwire.id);
          return found?.text ?? null;
        },
      };
    },
  };
}

export type KnowledgeStore = ReturnType<typeof knowledgeStore>;
