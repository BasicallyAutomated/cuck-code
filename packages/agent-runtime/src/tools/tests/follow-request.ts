/**
 * `declare_test_update` (2026-12-09): the
 * agent declares, BEFORE it edits them, that existing tests pin the behaviour the person asked to change, quoting the
 * person's words. The host checks the quote against the person's OWN messages in the session (never an agent's, a
 * worker brief's or a tool result's) and records the declaration; test protection (../../guards/test-protect.ts) then
 * lets edits to exactly those test files through without a card, while the turn's end still sends back a deletion, a
 * skip, an `.only` or a removed or loosened assertion. The person sees each one in the reply. The acceptance list, the spec and the runner config are never declared:
 * they change through `propose_test_change`.
 *
 * Its own folder (not `test-guard`), so a Claude Code run is lent it too (server/features/sessions/engine-run-tools.ts):
 * the declaration and what the person sees are the same there.
 */
import { comparablePath, protectedKind } from '../../guards/test-paths.ts';
import type { AgentSession } from '../../types.ts';
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';

export const TEST_FOLLOW_FOLDER = 'test-follow';
export const DECLARE_TEST_UPDATE = 'declare_test_update';

export interface TestFollowDeclaration {
  /** Root-relative existing test files that pin the old behaviour. */
  readonly paths: readonly string[];
  /** The person's own words asking for the change, quoted exactly (a part of one message). */
  readonly request: string;
  /** What the tests expect now (the old behaviour). */
  readonly was: string;
  /** What they will expect (the new behaviour). */
  readonly now: string;
}

export interface TestFollowAnswer {
  readonly paths: readonly string[];
  /** Old → new, as declared (the reply's note shows them: src/features/code/views/tests-followed.ts). */
  readonly was: string;
  readonly now: string;
  /** What the agent should do now, in one line. */
  readonly next: string;
}

export interface TestFollowAccess {
  /** Checks the quote against the person's own words and records the declaration, or refuses saying why. */
  declare(
    session: AgentSession,
    declaration: TestFollowDeclaration,
    signal: AbortSignal,
  ): Promise<{ readonly ok: true; readonly value: TestFollowAnswer } | { readonly ok: false; readonly reason: string }>;
  /** The project runner's own test globs (a file they name is a test too); default: none. */
  testGlobs?(session: AgentSession, signal: AbortSignal): Promise<readonly string[]>;
}

const declareInput = object({
  paths: f.strings('The existing test files (root-relative) that pin the behaviour the person asked to change.', 20),
  request: f.string(
    'The person’s own words asking for the change, copied exactly from one of their messages in this chat (a part of it is enough).',
    { min: 8, max: 1000 },
  ),
  was: f.string('What those tests expect now: the old behaviour.', { min: 3, max: 400 }),
  now: f.string('What they will expect: the new behaviour the person asked for.', { min: 3, max: 400 }),
});

export function createTestFollowToolSet(access: TestFollowAccess): ToolSet {
  return defineToolSet(TEST_FOLLOW_FOLDER, () => [
    defineTool({
      name: DECLARE_TEST_UPDATE,
      description:
        'Declares that existing tests pin a behaviour the PERSON asked to change, so they are updated with the change ' +
        '(call it before editing them). Quote the person’s own words exactly; the app checks them against their ' +
        'messages in this chat and refuses anyone else’s words. Then edit exactly those tests to assert the new ' +
        'behaviour at least as strongly: no card is needed, but deleting a test, skipping or focusing tests, or removing ' +
        'or loosening an assertion still needs propose_test_change. Name each test in your reply (file, old → new, the ' +
        'words). A test that contradicts the request for any other reason, or pins behaviour not asked to change: stop ' +
        'and report it instead. New test files never need it.',
      input: declareInput.schema,
      inputJsonSchema: declareInput.json,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (input) => `tests follow the request: ${input.paths.join(', ')}`.slice(0, 300),
      async execute(context, input): Promise<AgentToolResult<TestFollowAnswer>> {
        const paths = [...new Set(input.paths.map(comparablePath).filter((path) => path !== ''))];
        if (paths.length === 0) return { ok: false, reason: 'invalid', message: 'name at least one test file' };
        const globs = (await access.testGlobs?.(context.session, context.signal)) ?? [];
        const other = paths.find((path) => protectedKind(path, globs) !== 'test');
        if (other !== undefined)
          return {
            ok: false,
            reason: 'invalid',
            message:
              protectedKind(other, globs) === null
                ? `${other} is not a test file: edit it directly, nothing needs declaring`
                : `${other} is the spec, the acceptance list or a runner config: those change through propose_test_change`,
          };
        const answer = await access.declare(
          context.session,
          { paths, request: input.request.trim(), was: input.was.trim(), now: input.now.trim() },
          context.signal,
        );
        return answer.ok ? { ok: true, value: answer.value } : { ok: false, reason: 'refused', message: answer.reason };
      },
    }),
  ]);
}
