/**
 * A Claude Code chat's permission mode is Claude Code's own (2026-12-01: in a Claude Code session its harness
 * handles its own session, permissions included; this app adds no second layer). Two things keep the running `claude`
 * on the chat's mode:
 *
 *  - A switch while a reply runs (`switchMode`: the mode switcher, the chat's settings) reaches the running process at
 *    once, through the run's `setMode` (Claude Code's `set_permission_mode`, ../engines/claude-code.ts), instead of at
 *    the next reply. 2026-12-01: a chat switched to Auto mid-reply went on asking about every Edit and `ls`.
 *  - An approved plan leaves Plan for the mode the chat had before it was put in Plan (kept here, in this process: a
 *    restart forgets it), else Ask (Claude Code's `default`): the session and Claude Code take the same mode
 *    (`planExitMode`). Before, an approved plan always moved the chat to Ask.
 *
 * Kept in memory, like the running turns themselves (./live.ts).
 */
import type { Mode } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { planExitMode } from '../engines/claude-code.ts';

interface LiveModes {
  /** The running Claude Code reply of each session: how its process takes a new mode. */
  readonly runs: Map<string, (mode: Mode) => Promise<void>>;
  /** The mode each session had before it was last switched to Plan. */
  readonly prePlan: Map<string, Mode>;
}

const registries = new WeakMap<AppServices, LiveModes>();

function liveModesOf(services: AppServices): LiveModes {
  let registry = registries.get(services);
  if (registry === undefined) {
    registry = { runs: new Map(), prePlan: new Map() };
    registries.set(services, registry);
  }
  return registry;
}

/** A Claude Code reply of `sessionId` runs: a mode switch reaches it through `setMode` until the returned detach. */
export function attachLiveMode(
  services: AppServices,
  sessionId: string,
  setMode: (mode: Mode) => Promise<void>,
): () => void {
  const runs = liveModesOf(services).runs;
  runs.set(sessionId, setMode);
  return () => {
    if (runs.get(sessionId) === setMode) runs.delete(sessionId);
  };
}

/** The session's mode changed from `from` to `to` (./service.ts `switchMode`): its running Claude Code follows now. */
export async function liveModeSwitched(services: AppServices, sessionId: string, from: Mode, to: Mode): Promise<void> {
  const registry = liveModesOf(services);
  if (to === 'plan' && from !== 'plan') registry.prePlan.set(sessionId, from);
  if (to === from) return;
  await registry.runs
    .get(sessionId)?.(to)
    .catch(() => undefined);
}

/** The mode a session in `mode` takes when the person approves its Claude Code plan (the engine's rule). */
export const sessionPlanExitMode = (services: AppServices, sessionId: string, mode: Mode): Mode =>
  planExitMode(mode, liveModesOf(services).prePlan.get(sessionId) ?? null);
