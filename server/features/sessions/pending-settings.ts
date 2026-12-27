/**
 * Settings changed while a reply runs (2026-11-29). The model and the effort are the
 * session's own choice already (./choice.ts: saved at once, read when a reply starts), and the permission mode applies
 * live. What only applies between turns is where the session runs: its harness (Cuck Code ↔ Claude Code), Claude
 * Code's carry and Ultracode switches, and a move to a paired instance or an SSH machine (./runs-on.ts › setRunsOn).
 * Changed mid-turn, those are kept here, shown as waiting (`CodeSessionRunsOn.pending`), and applied in the order they
 * were made when the reply ends (./mid-turn.ts), so the last value of each wins. The running reply keeps what it
 * started with. In memory, like the running reply: a restart keeps the settings as they were.
 */
import type { CodeSessionRunsOnPending, SetCodeSessionRunsOnRequest } from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import type { AppServices } from '../../core/module.ts';

/** What waits for a session's running reply to end. */
export interface PendingRunsOn {
  /** Who made the changes (each is applied as them). */
  readonly principal: Principal;
  readonly clientHosted: boolean;
  /** The changes, oldest first. */
  readonly requests: readonly SetCodeSessionRunsOnRequest[];
}

/** Whether `request` only flips a switch (`setRunsOn`'s first branch): no move. */
export const switchesOnly = (request: SetCodeSessionRunsOnRequest): boolean =>
  (request.claudeCode !== undefined ||
    request.harness !== undefined ||
    request.carryConversation !== undefined ||
    request.ultracode !== undefined) &&
  request.peer === null &&
  request.machine === undefined;

/** What the changes add up to, as the runs-on answer shows it (each switch's last value; whether a move waits). */
export function pendingView(requests: readonly SetCodeSessionRunsOnRequest[]): CodeSessionRunsOnPending | undefined {
  if (requests.length === 0) return undefined;
  let view: CodeSessionRunsOnPending = {};
  for (const request of requests) {
    if (!switchesOnly(request)) {
      view = { ...view, move: true };
      continue;
    }
    view = {
      ...view,
      // A harness wins over the Claude Code switch (as `setRunsOn` applies them): the last one made names it.
      ...(request.claudeCode === undefined || request.harness !== undefined
        ? {}
        : {
            claudeCode: request.claudeCode,
            harness: request.claudeCode ? ('claude-code' as const) : ('cuck-code' as const),
          }),
      ...(request.harness === undefined
        ? {}
        : { harness: request.harness, claudeCode: request.harness === 'claude-code' }),
      ...(request.carryConversation === undefined ? {} : { carryConversation: request.carryConversation }),
      ...(request.ultracode === undefined ? {} : { ultracode: request.ultracode }),
    };
  }
  return view;
}

export class PendingSettings {
  readonly #bySession = new Map<string, PendingRunsOn>();

  /** Keeps `request` for when `sessionId`'s reply ends, after the ones already waiting. */
  add(sessionId: string, principal: Principal, clientHosted: boolean, request: SetCodeSessionRunsOnRequest): void {
    const waiting = this.#bySession.get(sessionId);
    this.#bySession.set(sessionId, {
      principal,
      clientHosted,
      requests: [...(waiting?.requests ?? []), request],
    });
  }

  /** What waits for the session, as shown; undefined: nothing. */
  view(sessionId: string): CodeSessionRunsOnPending | undefined {
    return pendingView(this.#bySession.get(sessionId)?.requests ?? []);
  }

  /** Takes what waits for the session (to apply it now); null: nothing. */
  take(sessionId: string): PendingRunsOn | null {
    const waiting = this.#bySession.get(sessionId) ?? null;
    this.#bySession.delete(sessionId);
    return waiting;
  }
}

const registries = new WeakMap<AppServices, PendingSettings>();

export function pendingSettingsOf(services: AppServices): PendingSettings {
  let registry = registries.get(services);
  if (registry === undefined) {
    registry = new PendingSettings();
    registries.set(services, registry);
  }
  return registry;
}
