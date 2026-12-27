/**
 * The Build Program, a workflow template the product ships (A4g.13): the process this build refined, reusable on
 * any project. It is in every workflow library as a server-wide (`hub`) entry nobody has to promote, so it can be
 * found, forked and run like any promoted workflow (../../library.ts reads `shippedLibraryEntries` and
 * `shippedWorkflow`). The spec, every rule with its reason: docs/design/BUILD-PROGRAM.md.
 *
 *   ./script.ts     the workflow script and its description
 *   ./bp/           the step tool the starter copies into the project (each workflow step is one call of it)
 *   ./dispatch.ts   its placement: classes of job, soft pins, spill, fitness, owner-first, notes; the idle check
 *   ./heartbeat.ts  the supervisor's tick: resume after a crash or an outage, flag real failures
 *   ./starter.ts    the "Build Program" starter: the plan, the repos, the machines
 *   ./rules.ts      every lesson as a rule with its reason
 */
import { createHash } from 'node:crypto';
import type { HowItWorks } from '@cuckcode/agent-runtime/workflows';
import type { CodeWorkflowChain, CodeWorkflowLibraryEntry } from '../../../../../src/api/contract/index.ts';
import { BUILD_PROGRAM_CHAIN, BUILD_PROGRAM_HOW, BUILD_PROGRAM_SOURCE } from './script.ts';

export { BUILD_PROGRAM_CHAIN, BUILD_PROGRAM_HOW, BUILD_PROGRAM_SOURCE } from './script.ts';
export { BUILD_RULES, RULE_SECTIONS, type BuildRule } from './rules.ts';
export { BUILD_PROGRAM_DISPATCH, createDispatcher, idleWhileFitWaits } from './dispatch.ts';
export { decide, heartbeat, TRANSIENT_ERROR } from './heartbeat.ts';
export { buildProgramStarter, BUILD_PROGRAM_QUESTIONS, placementFor } from './starter.ts';

export interface ShippedWorkflow {
  /** A fixed id, so a library entry, a fork's parent and a link keep naming it across releases. */
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly version: number;
  readonly source: string;
  readonly sha: string;
  readonly how: HowItWorks;
  readonly chain: CodeWorkflowChain;
  /** The placement policy it refers to by name (the starter makes one with the project's machines). */
  readonly placement: string;
  readonly shippedAt: string;
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

export const BUILD_PROGRAM_ENTRY_ID = '0b5e1d2a-7c4f-4a13-9e0d-a4b13d5f0013';

export const SHIPPED_WORKFLOWS: readonly ShippedWorkflow[] = [
  {
    id: BUILD_PROGRAM_ENTRY_ID,
    name: 'build-program',
    description:
      'The Build Program: plan and ledger, sweep, lanes in worktrees with pre-flight, a batched merge queue, one wave gate, close. Resumed by the heartbeat after crashes and outages.',
    version: 1,
    source: BUILD_PROGRAM_SOURCE,
    sha: sha256(BUILD_PROGRAM_SOURCE),
    how: BUILD_PROGRAM_HOW,
    chain: BUILD_PROGRAM_CHAIN,
    placement: 'build-program',
    shippedAt: '2026-11-17T00:00:00.000Z',
  },
];

/** The shipped workflows as library entries (server-wide, shown to everyone, promoted by nobody). */
export const shippedLibraryEntries = (): readonly CodeWorkflowLibraryEntry[] =>
  SHIPPED_WORKFLOWS.map((workflow) => ({
    id: workflow.id,
    scope: 'hub',
    name: workflow.name,
    description: workflow.description,
    version: workflow.version,
    sha: workflow.sha,
    fromProjectId: null,
    promotedBy: null,
    promotedAt: workflow.shippedAt,
    how: workflow.how,
  }));

export const shippedWorkflow = (id: string): ShippedWorkflow | null =>
  SHIPPED_WORKFLOWS.find((workflow) => workflow.id === id) ?? null;
