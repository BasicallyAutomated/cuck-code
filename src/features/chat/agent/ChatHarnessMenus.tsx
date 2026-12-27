/**
 * The chat's Harness menu and, on Claude Code, its Claude account menu, on this app's agent or OpenCode its API keys
 * per platform (./use-chat-harness.tsx): the Code tab's own
 * (src/app/code/harness), loaded with their first use rather than with the chat's start-up chunk.
 */
import { lazy, Suspense } from 'react';
import type { UnstartedHarness } from '../../../app/code/harness/harnesses.ts';

const HarnessMenu = lazy(() =>
  import('../../../app/code/harness/HarnessMenu.tsx').then((module) => ({ default: module.HarnessMenu })),
);
const ClaudeAccountMenu = lazy(() =>
  import('../../../app/code/harness/ClaudeAccountMenu.tsx').then((module) => ({ default: module.ClaudeAccountMenu })),
);
const AccountPicksMenu = lazy(() =>
  import('../../../app/code/harness/AccountPicksMenu.tsx').then((module) => ({ default: module.AccountPicksMenu })),
);

export function ChatHarnessMenus({
  sessionId,
  running,
  compact,
  unstarted,
  projectless,
}: {
  /** The chat's agent session; null: none yet (`unstarted` says what a pick does). */
  readonly sessionId: string | null;
  readonly running: boolean;
  readonly compact: boolean;
  readonly unstarted?: UnstartedHarness;
  /** Whether the chat has no project (the account menu's wording); absent: no account menu (/chat before it exists). */
  readonly projectless?: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <HarnessMenu
        sessionId={sessionId}
        running={running}
        compact={compact}
        {...(unstarted === undefined ? {} : { unstarted })}
      />
      {sessionId === null || projectless === undefined ? null : (
        <ClaudeAccountMenu sessionId={sessionId} running={running} compact={compact} projectless={projectless} />
      )}
      {sessionId === null || projectless === undefined ? null : (
        <AccountPicksMenu sessionId={sessionId} compact={compact} />
      )}
    </Suspense>
  );
}
