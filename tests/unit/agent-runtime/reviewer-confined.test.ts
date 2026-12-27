/**
 * Recursive deletes in a confined session (2026-11-26, local test 2: Auto sent five `rm -rf "$PROFILE"` of a folder in
 * the project's own scratch space to the person, one at a time, and the turn waited 20 minutes for the first). When
 * the session's own commands run in the sandbox (`context.confined`), nothing beyond the project can be deleted, so
 * such a delete goes to the reviewer model instead of always to the person.
 *
 * Negative controls: without `confined` the same command still goes to the person; `rm -rf /` and the other truly
 * destructive patterns are still screened when confined; a delete on another machine is still screened.
 */
import { describe, expect, it } from 'vitest';
import { SCREENS, type ReviewContext, type ReviewRequest } from '../../../packages/agent-runtime/src/index.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';

const session = { id: 's1', projectId: 'p1', mode: 'auto' } as unknown as AgentSession;
const context: ReviewContext = {
  goal: 'Build a tip calculator and screenshot it',
  title: 'Local test 2',
  focus: null,
  personMessages: [],
  actions: [],
  machines: [],
  projectFolder: '/data/projects/Local test 2 - tip calculator page',
};
const TEST2 =
  'cd "/data/projects/Local test 2 - tip calculator page" && P=".cuckcode/scratch/91b78ed5/cp3" && rm -rf "$P" && ' +
  'chromium --headless --no-sandbox --user-data-dir="$P" --screenshot=out.png "file://$PWD/index.html"';

const requestOf = (target: string, confined: boolean, machineId?: string): ReviewRequest => ({
  session,
  task: 'continue',
  recent: [],
  action: { sessionId: 's1', tool: 'cmd.run', effect: 'execute', target, sessionRule: null },
  ledger: { kind: 'reviewerCheck', projectId: 'p1', sessionId: 's1', checkId: 'c1' },
  ...(machineId === undefined ? {} : { machineId }),
  context: confined ? { ...context, confined: true } : context,
});

const screened = (request: ReviewRequest): string | null =>
  SCREENS.map((screen) => screen(request)).find((reason) => reason !== null) ?? null;

describe('recursive deletes in a confined session', () => {
  it('a delete the screen cannot resolve goes to the reviewer model when the session is confined', () => {
    expect(screened(requestOf(TEST2, true))).toBeNull();
  });

  it('without the sandbox it still goes to the person (the negative control)', () => {
    expect(screened(requestOf(TEST2, false))).toContain('recursive delete');
  });

  it('still screens the truly destructive ones, and a delete on another machine', () => {
    expect(screened(requestOf('rm -rf /', true))).not.toBeNull();
    expect(screened(requestOf('rm -rf ~', true))).not.toBeNull();
    expect(screened(requestOf(TEST2, true, 'm_other'))).toContain('recursive delete');
  });
});
