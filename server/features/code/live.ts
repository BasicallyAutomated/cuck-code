/**
 * The code module's live parts (A1.13): terminals and test runs. Both are held in this server process (a restart
 * ends them) and belong to the person who started them: only they see them, send them input or stop them (anyone
 * else gets `not_found`). A test run's output goes to that person over the realtime connection as `code.output` events
 * with a per-stream `seq` (ephemeral: the NOTIFY payload, never stored), `code.test` per finished case, then one
 * `code.exit`. A terminal's output carries offsets instead (`code.terminal.output`, ./terminal-logs.ts), so a client
 * that reconnects asks for what it missed (`code.terminal.attach`, `attach` below); it ends with `code.exit` too.
 *
 * Terminal output is coalesced for a few milliseconds (a shell writes a byte at a time; each event is a NOTIFY).
 */
import { randomUUID } from 'node:crypto';
import type { CodeTerminal, CodeTestRun, RealtimeEvent } from '../../../src/api/contract/index.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import { HttpError, notFound } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import type { OpenedTerminal } from './execution.ts';
import { TerminalStreams } from './terminal-logs.ts';
import { callTool } from './tools.ts';

const COALESCE_MS = 8;
const COALESCE_CHARS = 3_000;

interface TerminalEntry {
  view: CodeTerminal;
  readonly userId: string;
  opened: OpenedTerminal | null;
}

interface RunEntry {
  run: CodeTestRun;
  readonly userId: string;
  readonly controller: AbortController;
}

/** Read through a call, so a status a callback changed meanwhile is seen. */
const stillOpen = (entry: TerminalEntry): boolean => entry.view.status === 'open';

export class LiveWork {
  readonly #services: AppServices;
  readonly #terminals = new Map<string, TerminalEntry>();
  readonly #runs = new Map<string, RunEntry>();
  readonly #seq = new Map<string, number>();
  readonly #streams: TerminalStreams;

  constructor(services: AppServices) {
    this.#services = services;
    this.#streams = new TerminalStreams((userId, event) => {
      this.#publish(userId, event);
    });
  }

  #publish(userId: string, event: RealtimeEvent): void {
    this.#services.hooks
      .publishRealtime(this.#services.db, { users: [userId] }, event, { ephemeral: true })
      .catch((error: unknown) => {
        this.#services.log.warn({ err: error, type: event.type }, 'code: a live event was not sent');
      });
  }

  #output(userId: string, streamId: string, stream: 'stdout' | 'stderr' | 'pty', data: string): void {
    const seq = (this.#seq.get(streamId) ?? 0) + 1;
    this.#seq.set(streamId, seq);
    this.#publish(userId, { type: 'code.output', streamId, seq, stream, data });
  }

  // ── terminals ─────────────────────────────────────────────────────────────────────────────────────

  /** Opens a terminal through `open` (the project's execution), streaming to `userId`. */
  async openTerminal(
    projectId: string,
    userId: string,
    size: { readonly cols: number; readonly rows: number },
    open: (sink: { data: (chunk: string) => void; exit: (code: number | null) => void }) => Promise<OpenedTerminal>,
  ): Promise<CodeTerminal> {
    const id = randomUUID();
    let pending = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      if (pending === '') return;
      const data = pending;
      pending = '';
      this.#streams.output(id, data);
    };
    const entry: TerminalEntry = {
      view: {
        id,
        projectId,
        shell: '',
        cols: size.cols,
        rows: size.rows,
        status: 'open',
        exitCode: null,
        createdAt: this.#services.now().toISOString(),
      },
      userId,
      opened: null,
    };
    this.#terminals.set(id, entry);
    this.#streams.open(id, userId);
    try {
      entry.opened = await open({
        data: (chunk) => {
          pending += chunk;
          if (pending.length >= COALESCE_CHARS) {
            clearTimeout(timer);
            flush();
          } else timer ??= setTimeout(flush, COALESCE_MS);
        },
        exit: (exitCode) => {
          clearTimeout(timer);
          flush();
          if (entry.view.status === 'exited') return;
          entry.view = { ...entry.view, status: 'exited', exitCode };
          this.#streams.exit(id, exitCode);
          this.#publish(userId, { type: 'code.exit', streamId: id, exitCode });
        },
      });
    } catch (error) {
      clearTimeout(timer);
      this.#terminals.delete(id);
      this.#streams.abandon(id);
      throw error;
    }
    entry.view = { ...entry.view, shell: entry.opened.shell };
    return entry.view;
  }

  #terminal(projectId: string, userId: string, terminalId: string): TerminalEntry {
    const entry = this.#terminals.get(terminalId);
    if (entry?.view.projectId !== projectId || entry.userId !== userId) throw notFound('The terminal');
    return entry;
  }

  async input(projectId: string, userId: string, terminalId: string, data: string): Promise<void> {
    const entry = this.#terminal(projectId, userId, terminalId);
    if (entry.view.status !== 'open' || entry.opened === null) return;
    await entry.opened.input(data);
  }

  async resize(projectId: string, userId: string, terminalId: string, cols: number, rows: number): Promise<void> {
    const entry = this.#terminal(projectId, userId, terminalId);
    if (entry.view.status !== 'open' || entry.opened === null) return;
    entry.view = { ...entry.view, cols, rows };
    await entry.opened.resize(cols, rows);
  }

  /**
   * `code.terminal.attach`: answers `reply` (that connection only) with the output after `fromOffset`, or
   * `code.terminal.gone` when the terminal is not this person's (or not in this process).
   */
  attachTerminal(
    projectId: string,
    userId: string,
    terminalId: string,
    fromOffset: number | null,
    reply: (event: RealtimeEvent) => void,
  ): void {
    const entry = this.#terminals.get(terminalId);
    if (entry?.view.projectId !== projectId || entry.userId !== userId) {
      reply({ type: 'code.terminal.gone', terminalId });
      return;
    }
    this.#streams.replay(terminalId, fromOffset, reply);
  }

  async closeTerminal(projectId: string, userId: string, terminalId: string): Promise<CodeTerminal> {
    const entry = this.#terminal(projectId, userId, terminalId);
    if (entry.view.status === 'open' && entry.opened !== null) {
      const exitCode = await entry.opened.close();
      // The exit frame may have marked it already while the close was answered.
      if (stillOpen(entry)) {
        entry.view = { ...entry.view, status: 'exited', exitCode };
        this.#streams.exit(terminalId, exitCode);
        this.#publish(userId, { type: 'code.exit', streamId: terminalId, exitCode });
      }
    }
    return entry.view;
  }

  // ── test runs ─────────────────────────────────────────────────────────────────────────────────────

  /** Starts a run on `host` and answers at once (status `running`); progress streams to `userId`. */
  startTests(
    projectId: string,
    userId: string,
    host: ToolHost,
    command: string,
    filter: string | undefined,
  ): CodeTestRun {
    const id = randomUUID();
    const controller = new AbortController();
    const run: CodeTestRun = {
      id,
      projectId,
      command,
      status: 'running',
      summary: { total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 },
      suites: [],
      startedAt: this.#services.now().toISOString(),
      finishedAt: null,
    };
    const entry: RunEntry = { run, userId, controller };
    this.#runs.set(id, entry);
    void callTool(
      host,
      'test.run',
      { command, ...(filter === undefined ? {} : { filter }) },
      {
        signal: controller.signal,
        onEvent: (event) => {
          if (event.kind === 'output') this.#output(userId, id, event.stream, event.data);
          else this.#publish(userId, { type: 'code.test', runId: id, testCase: event.case });
        },
      },
    )
      .then((result) => {
        if (entry.run.status !== 'running') return;
        entry.run = result.ok
          ? {
              ...entry.run,
              status: result.output.status,
              summary: result.output.summary,
              suites: result.output.suites,
              finishedAt: this.#services.now().toISOString(),
            }
          : { ...entry.run, status: 'error', finishedAt: this.#services.now().toISOString() };
        if (!result.ok) this.#output(userId, id, 'stderr', `${result.error.message}\n`);
        this.#publish(userId, { type: 'code.exit', streamId: id, exitCode: result.ok ? result.output.exitCode : null });
      })
      .finally(() => {
        void host.dispose();
      });
    return run;
  }

  testRun(projectId: string, userId: string, runId: string): CodeTestRun {
    const entry = this.#runs.get(runId);
    if (entry?.run.projectId !== projectId || entry.userId !== userId) throw notFound('The test run');
    return entry.run;
  }

  cancelTests(projectId: string, userId: string, runId: string): CodeTestRun {
    const entry = this.#runs.get(runId);
    if (entry?.run.projectId !== projectId || entry.userId !== userId) throw notFound('The test run');
    if (entry.run.status === 'running') {
      entry.run = { ...entry.run, status: 'cancelled', finishedAt: this.#services.now().toISOString() };
      entry.controller.abort();
      this.#publish(userId, { type: 'code.exit', streamId: runId, exitCode: null });
    }
    return entry.run;
  }

  /** Ends the project's terminals and test runs (it is being deleted): each closes, then is forgotten. */
  async endProject(projectId: string): Promise<void> {
    for (const [id, entry] of this.#runs) {
      if (entry.run.projectId !== projectId) continue;
      if (entry.run.status === 'running') this.cancelTests(projectId, entry.userId, id);
      this.#runs.delete(id);
      this.#seq.delete(id);
    }
    const terminals = [...this.#terminals.entries()].filter(([, entry]) => entry.view.projectId === projectId);
    await Promise.all(
      terminals.map(async ([id, entry]) => {
        await this.closeTerminal(projectId, entry.userId, id).catch(() => null);
        this.#terminals.delete(id);
        this.#streams.abandon(id);
        this.#seq.delete(id);
      }),
    );
  }

  /** Ends everything (shutdown). */
  async dispose(): Promise<void> {
    for (const entry of this.#runs.values()) entry.controller.abort();
    await Promise.all(
      [...this.#terminals.values()].map((entry) =>
        entry.view.status === 'open' && entry.opened !== null
          ? entry.opened.close().catch(() => null)
          : Promise.resolve(null),
      ),
    );
    this.#terminals.clear();
    this.#streams.dispose();
  }
}

/** A tool host's test command as the run shows it (the project's, else the host's default). */
export function testCommandOf(command: string | null, fallback: string): string {
  if (command !== null && command.trim() === '') throw new HttpError('validation', 'The test command is blank.');
  return command ?? fallback;
}
