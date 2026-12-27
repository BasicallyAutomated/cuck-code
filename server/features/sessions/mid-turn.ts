/**
 * Mid-turn messages and settings (2026-11-29): a message sent while the session answers is a STEER of that
 * reply (`steerCodeMessage` → ./steers.ts), and a setting changed meanwhile waits for its end (./pending-settings.ts).
 * When the reply is over (`onTurnReleased`), in this order: the waiting settings are applied (the last value of each
 * wins), then the reply the late messages start runs, on the settings as they are now. That reply is started here,
 * with nobody following it (it runs on, like any reply nobody watches); the page that sent the message follows it by
 * its id (`carried` names it), and whichever asks first starts it (./live.ts › claimStart).
 */
import type { SteerCodeMessageRequest, SteerCodeMessageResult } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { HttpError, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { liveTurnsOf, onTurnReleased } from './live.ts';
import { pendingSettingsOf } from './pending-settings.ts';
import { setRunsOn } from './runs-on.ts';
import { reply, sessionFor } from './service.ts';
import { steersOf } from './steers.ts';
import { installThinkingSquash } from './thinking-squash-live.ts';

/**
 * A message sent while the reply runs: queued for it (it lands at its next step), or `idle` when no reply runs here
 * (the page sends it as a message, which starts one).
 */
export async function steerMessage(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  request: SteerCodeMessageRequest,
): Promise<SteerCodeMessageResult> {
  const session = await sessionFor(services, principal, sessionId);
  if (session.status === 'closed') throw validation('This session is closed.');
  if (request.content.trim() === '') throw validation('A message needs words.');
  const runKey = liveTurnsOf(services).running(sessionId);
  if (runKey === null) return { status: 'idle', replyId: null };
  steersOf(services).add(sessionId, {
    id: request.clientMessageId,
    text: request.content,
    replyId: request.assistantClientMessageId,
    principal,
    sentAt: services.now().getTime(),
    runKey,
  });
  return { status: 'queued', replyId: runKey };
}

const installed = new WeakSet<AppServices>();

/** What waits for each reply's end runs at its end (once per app). */
export function installMidTurn(services: AppServices): void {
  if (installed.has(services)) return;
  installed.add(services);
  // A finished reply's reasoning deltas, one saved row per stretch (./thinking-squash-live.ts).
  installThinkingSquash(services);
  onTurnReleased(services, (_runKey, sessionId) => {
    void afterTurn(services, sessionId).catch((error: unknown) => {
      services.log.warn({ err: error, sessionId }, 'sessions: what waited for a reply to end did not run');
    });
  });
}

/** The waiting settings, then the reply late messages start (the steps above). Exported for the verifier. */
export async function afterTurn(services: AppServices, sessionId: string): Promise<void> {
  await applyPendingSettings(services, sessionId);
  await startCarried(services, sessionId);
}

async function applyPendingSettings(services: AppServices, sessionId: string): Promise<void> {
  // Another reply already runs (one a page asked for first): what waits keeps waiting for that one's end.
  if (liveTurnsOf(services).running(sessionId) !== null) return;
  const waiting = pendingSettingsOf(services).take(sessionId);
  if (waiting === null) return;
  for (const request of waiting.requests) {
    try {
      const session = await sessionFor(services, waiting.principal, sessionId);
      await setRunsOn(services, waiting.principal, session, request, waiting.clientHosted);
    } catch (error) {
      // A move the peer refused now: said in the log; the session stays where it was (its runs-on answer says where).
      services.log.warn({ err: error, sessionId }, 'sessions: a setting changed mid-turn could not be applied');
    }
  }
}

async function startCarried(services: AppServices, sessionId: string): Promise<void> {
  const steers = steersOf(services);
  const next = steers.carriedIn(sessionId)[0];
  if (next === undefined || liveTurnsOf(services).running(sessionId) !== null) return;
  const controller = new AbortController();
  try {
    // Started by asking for it; once it has (its first event), it runs on with nobody following.
    for await (const _event of reply(services, next.principal, sessionId, next.replyId, next.input, controller.signal))
      break;
  } catch (error) {
    // Another reply runs now (a schedule, a page): it waits for that one's end. Anything else ends it: said in the log.
    const busy = error instanceof HttpError && error.message.includes('already answering');
    if (!busy) steers.dropCarried(next.replyId);
    services.log.warn({ err: error, sessionId }, 'sessions: the reply a late message starts did not start');
  }
}
