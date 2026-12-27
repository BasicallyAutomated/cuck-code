/**
 * verify-lanes' integrator mutants (A2b.9): each weakens ONE rule of ./lanes-integrator-checks.ts' claims, and its
 * check must fail against it.
 */
import { Integrator, type RebaseResult } from '../../../server/features/lanes/integrator/integrator.ts';
import { TrivialConflictPolicy } from '../../../server/features/lanes/integrator/policy.ts';
import { MergeQueue } from '../../../server/features/lanes/queue.ts';
import { REAL, type Implementations } from './lanes-fixture.ts';
import type { INTEGRATOR_CHECKS } from './lanes-integrator-checks.ts';

/** "main moved" is never sent: no log entry, no event for the other lanes. */
class SilentQueue extends MergeQueue {
  protected override announce(): Promise<void> {
    return Promise.resolve();
  }
}

/** Every hunk is "trivial": main's side wins, so a real conflict silently drops the lane's change. */
class GreedyPolicy extends TrivialConflictPolicy {
  protected override judge = (hunk: { readonly main: readonly string[] }) =>
    ({ kind: 'trivial', rule: 'same', lines: hunk.main }) as const;
}

/** Resolves nothing: every conflict goes back to the lane. */
class TimidPolicy extends TrivialConflictPolicy {
  protected override judge = () => ({ kind: 'real' }) as const;
}

/** Tells the lanes, never rebases them. */
class NoRebaseIntegrator extends Integrator {
  override rebaseLanes(): Promise<readonly RebaseResult[]> {
    return Promise.resolve([]);
  }
}

/** Never asks a person, however often a lane comes back. */
class NeverAskIntegrator extends Integrator {
  constructor(options: ConstructorParameters<typeof Integrator>[0]) {
    super({ ...options, returnsBeforePerson: Number.POSITIVE_INFINITY });
  }
}

/** Joins the directory whatever the lane count (starts at once, never leaves). */
class EagerIntegrator extends Integrator {
  override stop(): void {
    // Stays.
  }
}

export interface IntegratorMutant {
  readonly name: string;
  readonly check: keyof typeof INTEGRATOR_CHECKS;
  readonly impl: Implementations;
}

export const INTEGRATOR_MUTANTS: readonly IntegratorMutant[] = [
  { name: 'a "main moved" notice that is never sent', check: 'mainMoved', impl: { ...REAL, Queue: SilentQueue } },
  { name: 'lanes told but never rebased', check: 'mainMoved', impl: { ...REAL, Integrator: NoRebaseIntegrator } },
  { name: 'every hunk taken as trivial', check: 'realConflict', impl: { ...REAL, Policy: GreedyPolicy } },
  { name: 'a person is never asked', check: 'realConflict', impl: { ...REAL, Integrator: NeverAskIntegrator } },
  { name: 'no trivial conflict resolved', check: 'trivialConflict', impl: { ...REAL, Policy: TimidPolicy } },
  {
    name: 'the integrator never leaves the directory',
    check: 'integratorStarts',
    impl: { ...REAL, Integrator: EagerIntegrator },
  },
];
