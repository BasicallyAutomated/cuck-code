/**
 * verify-done's mutants: each swaps ONE implementation for a broken one, and its check must fail (./done-checks.ts).
 * A mutant that survives means the check does not prove its claim.
 */
import type { DoneDefinition } from '../../../packages/agent-runtime/src/contract/done.ts';
import { createDoneVerifier, type DoneVerifier } from '../../../packages/agent-runtime/src/verifier/index.ts';
import { REAL, type CheckName, type Impl } from './done-checks.ts';

export interface DoneMutant {
  readonly name: string;
  readonly check: CheckName;
  readonly impl: Impl;
}

/** Agrees with everything: the task closes whatever its checks say. */
const rubberStamp: Impl = {
  ...REAL,
  verifier: (deps) => {
    const real = createDoneVerifier(deps);
    return {
      async verify(task, signal) {
        const verdict = await real.verify(task, signal);
        return { reasons: [], report: { ...verdict.report, agrees: true } };
      },
    };
  },
};

/** Reads the definition once, when it is built, and keeps it. */
const cachedDefinition: Impl = {
  ...REAL,
  verifier: (deps) => {
    let kept: Promise<DoneDefinition | null> | null = null;
    return createDoneVerifier({
      ...deps,
      definition: (projectId, signal) => (kept ??= deps.definition(projectId, signal)),
    });
  },
};

/** Never runs mutation testing, whatever the definition says. */
const noMutation: Impl = {
  ...REAL,
  verifier: (deps) =>
    createDoneVerifier({
      ...deps,
      definition: async (projectId, signal) => {
        const found = await deps.definition(projectId, signal);
        return found === null ? null : { ...found, mutation: { ...found.mutation, enabled: false } };
      },
    }),
};

/** The mutator mutated: it plants nothing. */
const barrenMutator: Impl = { ...REAL, mutator: () => [] };

/** Treats "nothing was planted" as a pass. */
const zeroPlantedPasses: Impl = {
  ...REAL,
  verifier: (deps) => {
    const real: DoneVerifier = createDoneVerifier(deps);
    return {
      async verify(task, signal) {
        const verdict = await real.verify(task, signal);
        const reasons = verdict.reasons.filter((reason) => !reason.includes('no mutant could be planted'));
        return { reasons, report: { ...verdict.report, agrees: reasons.length === 0 } };
      },
    };
  },
};

/** Never writes the original back after a mutant. */
const noRestore: Impl = {
  ...REAL,
  workspace: (world) => {
    const firstSeen = new Map<string, string>();
    return {
      async read(path, signal) {
        const content = await world.workspace.read(path, signal);
        if (content !== null && !firstSeen.has(path)) firstSeen.set(path, content);
        return content;
      },
      async write(path, content, signal) {
        if (firstSeen.get(path) === content) return;
        await world.workspace.write(path, content, signal);
      },
    };
  },
};

export const MUTANTS: readonly DoneMutant[] = [
  { name: 'the verifier is skipped (rubber stamp)', check: 'doneOnlyWhenAllPass', impl: rubberStamp },
  { name: 'the definition is read once', check: 'midTaskChange', impl: cachedDefinition },
  { name: 'mutation testing never runs', check: 'provesNothingBlocks', impl: noMutation },
  { name: 'the mutator plants nothing', check: 'provesNothingBlocks', impl: barrenMutator },
  { name: 'nothing planted counts as a pass', check: 'plantsNothingIsCaught', impl: zeroPlantedPasses },
  { name: 'the original is never written back', check: 'treeRestored', impl: noRestore },
];
