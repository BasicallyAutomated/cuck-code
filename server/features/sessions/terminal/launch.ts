/**
 * How a session's terminal starts its program (terminal mode, ./service.ts): one program on a TTY of its own, never a
 * shell the person types into. The command line goes into a private launch file (`exec '<binary>' '<arg>' …`) that
 * script(1) runs, so a long argument (the memory block) is the program's own argument and never part of script's
 * command string. An interactive program needs a TTY: a machine without script(1) (and not macOS) cannot open one.
 */
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { findScript } from '../../../../packages/tool-host/src/node/pty.ts';
import { launchOf, type CommandLaunch } from '../../code/command-terminal.ts';

export interface TerminalLaunch {
  /** What the terminal's tab names it (`claude`, `cuck`). */
  readonly name: string;
  readonly binary: string;
  readonly args: readonly string[];
  readonly cwd: string;
  /** Exactly the program's environment (built, never this process's own). */
  readonly env: Readonly<Record<string, string>>;
  /** A private folder of this terminal's (0700): its launch file and run files, removed by `cleanup`. */
  readonly runDir: string;
  /** Undoes what the launch set up (its run folder, a tools server); called once its program ended. */
  readonly cleanup: () => Promise<void>;
}

/** Whether this machine can give an interactive program a TTY. */
export const ttyAvailable = (env: Readonly<Record<string, string | undefined>> = process.env): boolean =>
  findScript(env) !== null || process.platform === 'darwin';

const quoted = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

/** Writes the launch file into the run folder and answers how script(1) starts it. */
export async function commandOf(
  launch: TerminalLaunch,
  size: { readonly cols: number; readonly rows: number },
  ttyFile: string | null,
): Promise<CommandLaunch> {
  const file = path.join(launch.runDir, 'launch.sh');
  await writeFile(file, `exec ${[launch.binary, ...launch.args].map(quoted).join(' ')}\n`, { mode: 0o700 });
  return launchOf('/bin/sh', [file], size, launch.env, ttyFile);
}
