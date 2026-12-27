/**
 * The hub's end of a terminal on a worker (protocol 1.3 `tty.*`, A3.6; packages/tool-host/src/wire/worker-terminals.ts):
 * a shell in an open lease's place on its worker (the worker's sandbox for a Sandbox lease, the machine inside the
 * request for a Direct one), shaped as the code module's terminal (server/features/code/execution.ts ›
 * `OpenedTerminal`), so the Code tab's terminal streams it over the server's realtime exactly as it streams one in
 * the hub's sandbox: the code module's log numbers it again by offset (../code/terminal-logs.ts), and a browser that
 * reconnects attaches from the offset it holds (A1.12).
 *
 * Two drops are covered, one per hop: the worker's connection (the worker keeps the terminal and its log, the link
 * asks for the output from where it is after the reconnect: nothing lost or doubled) and the browser's (the code
 * module's log). Only the lease's holder opens one, only while its worker is connected, and only on a worker that
 * announced the terminal frames.
 */
import { MachineRefusal, type MachinesService } from './service.ts';

/** What the terminal streams (the code module's `TerminalSink`). */
export interface WorkerTerminalSink {
  readonly data: (chunk: string) => void;
  readonly exit: (exitCode: number | null) => void;
}

/** The code module's `OpenedTerminal`, over the worker. */
export interface OpenedWorkerTerminal {
  readonly shell: string;
  /** The terminal's name on the worker link (tests, the audit). */
  readonly terminalId: string;
  input(data: string): Promise<void>;
  resize(cols: number, rows: number): Promise<void>;
  close(): Promise<number | null>;
}

/** Opens a terminal in lease `leaseId`'s place, for its holder `userId`; refused otherwise. */
export async function openWorkerTerminal(
  service: MachinesService,
  leaseId: string,
  userId: string,
  size: { readonly cols: number; readonly rows: number; readonly cwd?: string },
  sink: WorkerTerminalSink,
): Promise<OpenedWorkerTerminal> {
  const live = service.liveLease(leaseId);
  if (live?.lease.userId !== userId) throw new MachineRefusal('not_found', 'No such lease.');
  if (!live.link.connected) throw new MachineRefusal('offline', 'The worker is offline.');
  const cwd = size.cwd === undefined || size.cwd === '' || size.cwd === '.' ? undefined : size.cwd;
  const opened = live.link.openTerminal(live.lease.id, {
    cols: size.cols,
    rows: size.rows,
    ...(cwd === undefined ? {} : { cwd }),
  });
  if (opened.terminal === null) throw new MachineRefusal('unsupported', opened.refused);
  const terminal = opened.terminal;
  let exitCode: number | null = null;
  terminal.onOutput((data) => {
    if (data !== '') sink.data(data);
  });
  terminal.onExit((code) => {
    exitCode = code;
    sink.exit(code);
  });
  try {
    await terminal.ready;
  } catch (error) {
    throw new MachineRefusal('unsupported', error instanceof Error ? error.message : 'the terminal did not open');
  }
  return {
    shell: '',
    terminalId: terminal.id,
    input: (data) => {
      terminal.input(data);
      return Promise.resolve();
    },
    resize: (cols, rows) => {
      terminal.resize(cols, rows);
      return Promise.resolve();
    },
    close: async () => (await terminal.close()) ?? exitCode,
  };
}
