/**
 * The verifier port over the runtime's definition-of-done verifier (A2b.3): an attempt is a task in its own lane, its
 * changed files what its branch changed against the lane's base. A server's verifier is ./host-verifier.ts.
 */
import type { DoneVerifier } from '../../../packages/agent-runtime/src/verifier/index.ts';
import type { CuckGitService } from '../git/service.ts';
import type { AttemptVerifierPort } from './types.ts';

export function doneVerifierPort(
  verifier: DoneVerifier,
  git: Pick<CuckGitService, 'changedFiles'>,
): AttemptVerifierPort {
  return {
    async verify(request, signal) {
      const changed = await git.changedFiles(request.lane.baseCommit, request.commit);
      const verdict = await verifier.verify(
        {
          id: request.attemptId,
          sessionId: request.sessionId ?? request.attemptId,
          projectId: request.lane.projectId,
          changedPaths: changed,
          addedTests: changed.filter((file) => /\.(test|spec)\./.test(file)),
        },
        signal,
      );
      return { agrees: verdict.reasons.length === 0, reasons: verdict.reasons };
    },
  };
}
