/**
 * Terminal mode (2026-11-29): a code session opened in its harness's own terminal on this machine, the chat
 * swapped for it. A Claude Code session runs the real interactive `claude` (./claude.ts), a Cuck Code session this
 * app's CLI (./cuck.ts), each resumed on THIS session; the terminal is the code module's (../../code/live.ts: its
 * realtime channel, its input, size and attach actions), keyed `session-terminal.<sessionId>`.
 *
 * One writer at a time (./registry.ts): while the terminal is open the chat's messages and a change of harness are
 * refused, and opening is refused while a reply runs. The terminal ends when its program exits (`/exit`) or on
 * `closeSessionTerminal`. A Claude Code terminal's turns come back into the chat from Claude Code's own transcript
 * (../claude-transcripts.ts: the app's pass every few seconds, a pass of this terminal's own when that pass does not
 * run, and one last read after the program ended, its last turn taken as it is) before the session is let go of.
 * A Cuck Code terminal's turns are the session's already: its CLI sends them through this server.
 */
import { randomBytes } from 'node:crypto';
import type { CodeSessionTerminal, CodeSessionTerminalHarness } from '../../../../src/api/contract/index.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import { conflict, HttpError, notFound, validation } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import { removeTtyFile, startCommandTerminal, ttyFileFor } from '../../code/command-terminal.ts';
import { liveOf } from '../../code/module.ts';
import { claudeCodeInstall } from '../../engines/claude-install.ts';
import { backgroundSyncRuns, SYNC_EVERY_MS, syncClaudeTranscriptsOnce } from '../claude-transcripts.ts';
import { toolHostKindOf } from '../client-host.ts';
import { liveTurnsOf } from '../live.ts';
import { machineRunsOnOf } from '../on-machine.ts';
import { claudeEngineOf } from '../on-claude-code.ts';
import { isChatsContainer } from '../projectless-runtime.ts';
import { runsOnOf } from '../runs-on.ts';
import { ownerOf, sessionFor } from '../service.ts';
import { claudeTerminalLaunch, type ClaudeTerminalRun } from './claude.ts';
import { cuckCliEntry, cuckTerminalLaunch } from './cuck.ts';
import { commandOf, ttyAvailable, type TerminalLaunch } from './launch.ts';
import { heldTerminal, heldTerminals, holdSession, sessionTerminalKey, type HeldTerminal } from './registry.ts';

/** How long a read of the terminal's state waits for the last read of an ended terminal's turns. */
const SETTLE_WAIT_MS = 30_000;

/** Where the session's terminal would run, and whether it can here (with why not). */
interface Placement {
  readonly harness: CodeSessionTerminalHarness;
  readonly refused: string | null;
}

async function placementOf(services: AppServices, principal: Principal, sessionId: string): Promise<Placement> {
  const session = await sessionFor(services, principal, sessionId);
  const owner = ownerOf(principal);
  const cuck = (refused: string | null): Placement => ({ harness: 'cuck', refused });
  if (await isChatsContainer(services, session.projectId)) return cuck('A chat without a project has no terminal.');
  if ((await toolHostKindOf(services, owner, sessionId)) === 'client')
    return cuck('This session’s tools run on your own computer: open it there.');
  if (
    (await runsOnOf(services, owner, sessionId)) !== null ||
    (await machineRunsOnOf(services, owner, sessionId)) !== null
  )
    return cuck('This session runs on another computer: move it back here first.');
  const engine = await claudeEngineOf(services, owner, session.projectId, sessionId);
  const tty = ttyAvailable() ? null : 'This machine cannot give a program a terminal (it has no script(1)).';
  if (engine.kind === 'claude-code') {
    const installed = (await claudeCodeInstall(services)).installed;
    return {
      harness: 'claude-code',
      refused: tty ?? (installed ? null : 'Claude Code isn’t installed on this machine.'),
    };
  }
  if (engine.kind === 'refused') return { harness: 'claude-code', refused: engine.message };
  return cuck(tty ?? ((await cuckCliEntry(services)) === null ? 'This app’s CLI isn’t on this machine.' : null));
}

function viewOf(sessionId: string, placement: Placement, held: HeldTerminal | null): CodeSessionTerminal {
  return {
    sessionId,
    harness: held?.harness ?? placement.harness,
    available: placement.refused === null,
    terminal: held?.state === 'open' ? held.view : null,
  };
}

const settled = (held: HeldTerminal): Promise<void> =>
  Promise.race([held.released, new Promise<void>((resolve) => setTimeout(resolve, SETTLE_WAIT_MS).unref())]);

/** The session's terminal as the chat shows it. An ended terminal is answered once its turns were read in. */
export async function sessionTerminalView(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<CodeSessionTerminal> {
  const placement = await placementOf(services, principal, sessionId);
  const held = heldTerminal(services, sessionId);
  if (held !== null && held.userId !== principal.userId) return viewOf(sessionId, placement, null);
  if (held?.state === 'ending') await settled(held);
  return viewOf(sessionId, placement, heldTerminal(services, sessionId));
}

/** The program ended: undo its launch, read its last turns in, then let the session take messages again. */
async function afterExit(
  services: AppServices,
  principal: Principal,
  held: HeldTerminal,
  launch: TerminalLaunch,
  claude: ClaudeTerminalRun | null,
  timer: ReturnType<typeof setInterval> | undefined,
): Promise<void> {
  held.state = 'ending';
  clearInterval(timer);
  try {
    await launch.cleanup().catch((error: unknown) => {
      services.log.warn({ err: error, sessionId: held.sessionId }, 'sessions: a terminal’s run files were not removed');
    });
    if (claude !== null)
      await syncClaudeTranscriptsOnce(services, principal, { ended: [claude.engineSessionId] }).catch(
        (error: unknown) => {
          services.log.warn({ err: error, sessionId: held.sessionId }, 'sessions: a terminal’s turns were not read');
        },
      );
  } finally {
    held.release();
  }
}

/** Opens the session in its harness's terminal, or answers the terminal already open. */
export async function openSessionTerminal(
  services: AppServices,
  principal: Principal,
  sessionId: string,
  size: { readonly cols: number; readonly rows: number },
): Promise<CodeSessionTerminal> {
  const session = await sessionFor(services, principal, sessionId);
  if (session.status === 'closed') throw validation('This session is closed.');
  const placement = await placementOf(services, principal, session.id);
  const already = heldTerminal(services, session.id);
  if (already !== null) {
    if (already.userId !== principal.userId) throw notFound('The session');
    if (already.state === 'open') return viewOf(session.id, placement, already);
    throw conflict(
      already.state === 'opening' ? 'The terminal is opening: try again in a moment.' : 'The terminal is ending.',
    );
  }
  if (placement.refused !== null) throw new HttpError('unavailable', placement.refused);
  const running = (): boolean => liveTurnsOf(services).running(session.id) !== null;
  if (running()) throw conflict('A reply is running in this session: wait for it to end (or stop it) first.');
  // Held from here, before anything awaits: a message sent meanwhile is refused.
  // A Cuck Code terminal's CLI writes its messages through this server: they carry this secret, the chat's do not.
  const writer = placement.harness === 'cuck' ? randomBytes(24).toString('base64url') : null;
  const held = holdSession(services, {
    sessionId: session.id,
    userId: principal.userId,
    harness: placement.harness,
    writer,
  });
  if (held === null) throw conflict('The terminal is opening: try again in a moment.');
  let launch: TerminalLaunch | null = null;
  try {
    let claude: ClaudeTerminalRun | null = null;
    if (placement.harness === 'claude-code') {
      const engine = await claudeEngineOf(services, ownerOf(principal), session.projectId, session.id);
      if (engine.kind !== 'claude-code') throw conflict('This session no longer runs on Claude Code.');
      const started = await claudeTerminalLaunch(services, principal, session, engine);
      launch = started;
      claude = started.run;
    } else launch = await cuckTerminalLaunch(services, principal, session, writer ?? '');
    // A reply that started in the moment before the hold won (its turn was already past the refusal).
    if (running()) throw conflict('A reply is running in this session: wait for it to end (or stop it) first.');
    const ttyFile = ttyFileFor('cc-session-terminal-');
    const command = await commandOf(launch, size, ttyFile);
    if (!command.resizable) removeTtyFile(ttyFile);
    const opened = launch;
    let timer: ReturnType<typeof setInterval> | undefined;
    const key = sessionTerminalKey(session.id);
    const view = await liveOf(services).openTerminal(key, principal.userId, size, (sink) =>
      Promise.resolve(
        startCommandTerminal(
          opened.name,
          command,
          opened.cwd,
          opened.env,
          sink,
          {
            exit: (exitCode) => {
              if (held.view !== null) held.view = { ...held.view, status: 'exited', exitCode };
              void afterExit(services, principal, held, opened, claude, timer);
            },
          },
          command.resizable ? ttyFile : null,
        ),
      ),
    );
    if (held.state === 'opening') {
      held.view = view;
      held.state = 'open';
    }
    held.close = async () => {
      await liveOf(services).closeTerminal(key, principal.userId, view.id);
    };
    // The app's own pass reads Claude Code's transcripts every few seconds; where it does not run, this terminal's does.
    if (claude !== null && !backgroundSyncRuns(services) && held.state === 'open') {
      timer = setInterval(() => {
        void syncClaudeTranscriptsOnce(services, principal).catch((error: unknown) => {
          services.log.warn({ err: error, sessionId: session.id }, 'sessions: a terminal’s turns were not read');
        });
      }, SYNC_EVERY_MS);
      timer.unref();
    }
    return viewOf(session.id, placement, held);
  } catch (error) {
    if (held.state === 'opening') {
      await launch?.cleanup().catch(() => undefined);
      held.release();
    }
    throw error;
  }
}

/** Ends the session's terminal (its turns are read in first); nothing when none is open. */
export async function closeSessionTerminal(
  services: AppServices,
  principal: Principal,
  sessionId: string,
): Promise<CodeSessionTerminal> {
  const placement = await placementOf(services, principal, sessionId);
  const held = heldTerminal(services, sessionId);
  if (held?.userId !== principal.userId) return viewOf(sessionId, placement, null);
  if (held.state === 'opening') throw conflict('The terminal is opening: try again in a moment.');
  if (held.state === 'open') await held.close?.();
  await settled(held);
  return viewOf(sessionId, placement, heldTerminal(services, sessionId));
}

/** Ends every session's terminal (the app is stopping). */
export async function endSessionTerminals(services: AppServices): Promise<void> {
  await Promise.all(
    heldTerminals(services).map((held) =>
      held.close === null ? Promise.resolve() : held.close().catch(() => undefined),
    ),
  );
}
