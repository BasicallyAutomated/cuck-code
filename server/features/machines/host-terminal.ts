/**
 * "This machine"'s terminal (2026-11-30): an interactive shell on the machine the app runs on, from
 * its details on the Machines page (`POST /v1/machines/hub/terminals`, the fleet's `hub` id), streamed like any other
 * machine's terminal (the code module's live terminals, keyed `machine.hub`).
 *
 * The same terminal as the Code tab's (../code/execution.ts `openLocalTerminal`, defaultPtyAdapter: a TTY through
 * script(1) where it is installed, else a shell over pipes), with three differences:
 *
 *  - WHERE: the projects folder (PROJECTS_ROOT), not one project's: every project is a `cd` away, and the app's data
 *    folder (its database, its secret key) is not where it starts.
 *  - WHAT IT INHERITS: only the base a shell needs (PATH, HOME, USER, SHELL, the locale, TERM, the temp and XDG
 *    folders: the tool host's `BASE_ENV_NAMES`), never a secret-looking name among them; never the app's own
 *    environment (its vendor keys, its tokens). The shell runs as the app's own user, so it may read what that user
 *    may read, the data folder included: no more than the person already holds, who runs the app and whose Code tab
 *    terminal and Free command mode reach the same files.
 *  - WHO: only the install's owner (the first person; not any other admin: it is a raw shell on their machine),
 *    pressing it themselves (`mayOpenHostTerminal`): the request carries the person's press key
 *    (../../core/auth/person-press.ts), which only the desktop app's window, the LAN page signed in with its password
 *    and AutoHUB's page door (the owner's own hub page; the hub refuses it while impersonating) add. Never a client
 *    holding only the launch token (the CLI, a session's own Bash, a browser on an open LAN page), never an MCP client
 *    or a queued run (a session id of its own), never the hub's own calls over the link (they carry the Bypass grant):
 *    no agent reaches a shell on the host through this road.
 *
 * Audited in the machine's event log (`machine_events`, machine id `hub`): who opened it, where, with which shell, and
 * how it ended. Never its input or output.
 */
import { HUB_DEVICE_ID } from '../../../src/api/contract/index.ts';
import { BASE_ENV_NAMES, isSecretName } from '../../../packages/tool-host/src/policy/env.ts';
import { defaultPtyAdapter, NodeFs } from '../../../packages/tool-host/src/node/index.ts';
import { canOnServer, isLocalPerson, LOCAL_SESSION_ID, type Principal } from '../../core/auth/principal.ts';
import { forbidden } from '../../core/errors.ts';
import { openLocalTerminal, type OpenedTerminal, type TerminalSink } from '../code/execution.ts';
import { logEvent, type MachinesDb } from './repo.ts';

/** The machine id "This machine" goes by on the Machines page and in its event log (the fleet board's `hub`). */
export const HOST_MACHINE_ID = HUB_DEVICE_ID;

/** Why anyone else is refused: where the person opens it. */
export const HOST_TERMINAL_REFUSED =
  'Open this machine’s terminal yourself: in the app’s window, on the LAN page signed in with its password, or inside AutoHUB.';

/** Its event log's actions. */
export const HOST_TERMINAL_OPENED = 'machine.terminal.opened';
export const HOST_TERMINAL_ENDED = 'machine.terminal.ended';

/**
 * Whether `principal` may open a shell on this machine: the install's owner (`isLocalPerson`: the first person, in
 * their personal organisation; never another admin, accounts phase 2b) pressing it themselves (`personPress`: the
 * request carries their press key), at their own page (`LOCAL_SESSION_ID`: not an MCP connection or a queued run),
 * and not one of the hub's calls over the link (which carry `code.mode.bypass`, ../app-link/hub-calls.ts).
 */
export function mayOpenHostTerminal(principal: Principal, personPress: boolean): boolean {
  return (
    personPress &&
    isLocalPerson(principal) &&
    principal.sessionId === LOCAL_SESSION_ID &&
    !canOnServer(principal, 'code.mode.bypass')
  );
}

/** The environment the shell starts with: the base a shell needs from `env`, no secret-looking name, a TERM. */
export function hostTerminalEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of BASE_ENV_NAMES) {
    const value = env[name];
    if (value !== undefined && !isSecretName(name)) out[name] = value;
  }
  out['TERM'] ??= 'xterm-256color';
  return out;
}

export interface HostTerminalOptions {
  readonly db: MachinesDb;
  /** Where it starts (the projects folder, as a real path). */
  readonly folder: string;
  readonly principal: Principal;
  /** Whether the request carries the person's press key (../../core/auth/person-press.ts `carriesPersonPress`). */
  readonly personPress: boolean;
  readonly size: { readonly cols: number; readonly rows: number };
  readonly sink: TerminalSink;
  /** The app's environment (default: this process's). */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** Opens the shell (refused `forbidden` to anyone but the person at their page) and records it. */
export async function openHostTerminal(options: HostTerminalOptions): Promise<OpenedTerminal> {
  const { db, folder, principal, size, sink } = options;
  if (!mayOpenHostTerminal(principal, options.personPress)) throw forbidden(HOST_TERMINAL_REFUSED);
  const fs = await NodeFs.create(folder);
  const env = hostTerminalEnv(options.env ?? process.env);
  let ended = false;
  const end = (exitCode: number | null): void => {
    if (ended) return;
    ended = true;
    void logEvent(db, HOST_MACHINE_ID, principal.userId, HOST_TERMINAL_ENDED, { exitCode }).catch(() => undefined);
  };
  const opened = openLocalTerminal(
    defaultPtyAdapter(fs, env),
    { cwd: '.', cols: size.cols, rows: size.rows, env },
    {
      data: sink.data,
      exit: (code) => {
        end(code);
        sink.exit(code);
      },
    },
  );
  await logEvent(db, HOST_MACHINE_ID, principal.userId, HOST_TERMINAL_OPENED, {
    folder: fs.root,
    shell: opened.shell,
  });
  return {
    ...opened,
    async close() {
      const code = await opened.close();
      end(code);
      return code;
    },
  };
}
