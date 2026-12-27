/**
 * `propose_test_change` (round two, lane TESTS; A5.45): the one way an existing test, acceptance item or spec file
 * changes while a turn implements (../../guards/test-protect.ts holds them read-only). The agent names the files and
 * why; the host files a card for the session's person; once the PERSON approves it (never a policy), edits to exactly
 * those files go through for the rest of the session and its workers (and the session that started it). The checks' own
 * configuration the done gate guards (./check-config.ts: tsconfig, vite.config, …) is proposed the same way: an
 * approved card is what lets the done gate count such a change (server/features/sessions/session-verifier.ts). EvilGenie measured that some test edits are legitimate (a wrong
 * test, a changed contract), so there is a way through, and it is the person's.
 *
 * Offered by the host (the server: `createTestChangeToolSet(testChangeAccess(...))` in its tool sets), never a
 * folder of its own: without the host's card there is nothing to propose to.
 */
import { comparablePath, isMixedRunnerFile, protectedKind } from '../../guards/test-paths.ts';
import { isCheckConfigFile } from './check-config.ts';
import type { AgentSession } from '../../types.ts';
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';

/**
 * The folder the test-protection and repro tools register under (not a profile folder: offered when the host gives
 * them). Not lent to Claude Code runs (server/features/sessions/engine-run-tools.ts › NOT_LENT): its own edits pass
 * none of this app's test seams, so the tools would describe a hold that is not there.
 */
export const QUALITY_TOOL_FOLDER = 'test-guard';

export const PROPOSE_TEST_CHANGE = 'propose_test_change';

export interface TestChangeProposal {
  /** Root-relative test, acceptance, spec or check-configuration files the change touches. */
  readonly paths: readonly string[];
  /** Why the test must change: which test, what it expects, why that is wrong or out of date. */
  readonly reason: string;
  /** What will change, in a sentence or a short diff. */
  readonly change: string;
}

export interface TestChangeListing {
  readonly id: string;
  readonly status: 'pending' | 'approved' | 'declined' | 'expired';
  readonly paths: readonly string[];
  /** What the agent should do now, in one line. */
  readonly next: string;
}

export interface TestChangeAccess {
  /** Files the card; answers it (possibly already decided: a person answers at once when watching). */
  propose(
    session: AgentSession,
    proposal: TestChangeProposal,
    signal: AbortSignal,
  ): Promise<{ readonly ok: true; readonly card: TestChangeListing } | { readonly ok: false; readonly reason: string }>;
  /** This session's proposals and those of the sessions above and under it, newest first. */
  list(session: AgentSession, signal: AbortSignal): Promise<readonly TestChangeListing[]>;
  /** The project runner's own test globs (a file they name is a test too); default: none. */
  testGlobs?(session: AgentSession, signal: AbortSignal): Promise<readonly string[]>;
}

const proposeInput = object({
  paths: f.strings(
    'The test, acceptance, spec or check-configuration (tsconfig, vite.config, …) files the change touches (root-relative).',
    20,
  ),
  reason: f.string('Why it must change: which test, what it expects, and why that is wrong or out of date.', {
    min: 10,
    max: 2000,
  }),
  change: f.string('What will change, in a sentence or a short diff.', { min: 3, max: 4000 }),
});
const listInput = object({});

export function createTestChangeToolSet(access: TestChangeAccess): ToolSet {
  return defineToolSet(QUALITY_TOOL_FOLDER, () => [
    defineTool({
      name: PROPOSE_TEST_CHANGE,
      description:
        'Asks the person to approve a change to EXISTING tests, acceptance items or the spec, which are read-only while ' +
        'you implement, or to the checks’ own configuration (tsconfig, vite.config, a runner config, package.json test ' +
        'scripts), which the done gate counts red until a person approves it. Use it only when a test is wrong or out ' +
        'of date (it contradicts the request, or the contract it checks changed on purpose), or the configuration ' +
        'change is part of the task: never to make failing code pass. Name the files, say which test expects what and ' +
        'why that must change, and what you will change. It answers at once with the card; edits to those files go ' +
        'through only after the PERSON approves it (list_test_changes shows where it stands). New test files never need it.',
      input: proposeInput.schema,
      inputJsonSchema: proposeInput.json,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (input) => `test change: ${input.paths.join(', ')}`.slice(0, 300),
      async execute(context, input): Promise<AgentToolResult<TestChangeListing>> {
        // As test protection compares them: `./tests/a.test.ts` and `tests\\a.test.ts` are `tests/a.test.ts`.
        const paths = [...new Set(input.paths.map(comparablePath).filter((path) => path !== ''))];
        if (paths.length === 0) return { ok: false, reason: 'invalid', message: 'name at least one file' };
        const globs = (await access.testGlobs?.(context.session, context.signal)) ?? [];
        const outside = paths.find(
          (path) => protectedKind(path, globs) === null && !isMixedRunnerFile(path) && !isCheckConfigFile(path),
        );
        if (outside !== undefined)
          return {
            ok: false,
            reason: 'invalid',
            message: `${outside} is not a test, runner or check configuration, acceptance or spec file: edit it directly, no card is needed`,
          };
        const answer = await access.propose(
          context.session,
          { paths, reason: input.reason.trim(), change: input.change.trim() },
          context.signal,
        );
        return answer.ok ? { ok: true, value: answer.card } : { ok: false, reason: 'refused', message: answer.reason };
      },
    }),
    defineTool({
      name: 'list_test_changes',
      description:
        'Lists the propose_test_change cards of this session and of the sessions above and under it (a worker and its ' +
        'lead share them), newest first: pending, approved (those files may now be ' +
        'edited), declined (keep the tests as they are: change the code, or stop and report the contradiction) or ' +
        'expired. Reading changes nothing.',
      input: listInput.schema,
      inputJsonSchema: listInput.json,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: () => 'test changes',
      async execute(context): Promise<AgentToolResult<readonly TestChangeListing[]>> {
        return { ok: true, value: await access.list(context.session, context.signal) };
      },
    }),
  ]);
}
