/**
 * A card waiting on the person (A2.3, L.4): the permission prompt goes out on its reply's stream, the supervisor
 * sees the session waiting, local mode files it as an approval too (./local-approvals.ts), and the FIRST answer (the
 * card's, or the approval's) decides it. The in-process runtime's prompts (./service.ts `ioFor`) and a peer engine's
 * prompts (./runs-on.ts, L.23) both wait here, so a prompt is answered the same way wherever its turn runs.
 */
import type { Part } from '@cuckcode/agent-runtime';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';
import type { PermissionRequestPart } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { hostingOf } from './hosting.ts';
import { liveTurnsOf } from './live.ts';
import { filePrompt, promptsFileApprovals, type FiledPrompt } from './local-approvals.ts';

/** Who a reply's prompts are filed for in local mode (./local-approvals.ts): its person and session. */
export interface PromptFiling {
  readonly principal: Principal;
  readonly session: { readonly id: string; readonly title: string };
}

/** Shows `part` (pending) on the reply `runKey` and waits for the person; an abort of `signal` denies it. */
export function waitForPerson(
  services: AppServices,
  runKey: string,
  sessionId: string,
  part: PermissionRequestPart,
  filing: PromptFiling | null,
  signal: AbortSignal,
): Promise<PermissionDecision> {
  const live = liveTurnsOf(services);
  const requestId = part.id;
  live.emit(runKey, { type: 'part', turnId: runKey, part: part as unknown as Part });
  // A2b.8: a session waiting on its person is the supervisor's to see now, not at its next minute's pass.
  hostingOf(services).supervise?.(sessionId);
  // L.4: local mode files the prompt as an approval too (the center, an in-app notification, the socket).
  const filed: Promise<FiledPrompt | null> =
    filing !== null && promptsFileApprovals(services)
      ? filePrompt(services, filing.principal, filing.session, part).catch((error: unknown) => {
          services.log.warn({ err: error, sessionId }, 'sessions: a prompt could not be filed as an approval');
          return null;
        })
      : Promise.resolve(null);
  return new Promise<PermissionDecision>((resolve) => {
    let done = false;
    const finish = (decision: PermissionDecision): void => {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', stop);
      resolve(decision);
    };
    const stop = (): void => {
      void filed.then((prompt) => prompt?.abandon());
      finish('deny');
    };
    if (signal.aborted) {
      stop();
      return;
    }
    signal.addEventListener('abort', stop, { once: true });
    live.wait(requestId, {
      sessionId,
      runKey,
      part,
      resolve: (decision) => {
        // Answered on the card: the approval leaves the center (cancelled), unless it decided this itself.
        if (!done) void filed.then((prompt) => prompt?.answeredOnCard());
        finish(decision);
      },
    });
    void filed.then(async (prompt) => {
      if (prompt === null) return;
      const decision = await prompt.decided;
      if (done) return;
      // The approval decided first: the card is answered with it, on the reply's stream like a card answer.
      try {
        answerPermission(services, sessionId, requestId, decision);
      } catch {
        finish(decision); // the waiter is gone (answered meanwhile): the first answer stands
      }
    });
  });
}

export function answerPermission(
  services: AppServices,
  sessionId: string,
  requestId: string,
  decision: PermissionDecision,
): PermissionRequestPart {
  const live = liveTurnsOf(services);
  const waiter = live.answer(sessionId, requestId, decision);
  if (waiter === null) throw notFound('The permission request');
  const answered: PermissionRequestPart = {
    ...(waiter.part as PermissionRequestPart),
    status: decision === 'deny' ? 'denied' : 'allowed',
    decision,
  };
  // The card as answered goes out on its reply, at its own index: the live page and the saved transcript show the
  // answer, not a prompt still pending.
  live.emit(waiter.runKey, { type: 'part', turnId: waiter.runKey, part: answered as unknown as Part });
  return answered;
}
