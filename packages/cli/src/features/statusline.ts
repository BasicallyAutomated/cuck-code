/**
 * A custom status line (A5.15): the `statusLine` setting is a command the PERSON wrote. Each time the line is due,
 * the CLI runs it (a shell, in the project folder, two seconds at most) with a JSON object about the session on its
 * standard input, and shows the first line it prints in place of the built-in line. Colours (SGR sequences) are
 * kept; every other control sequence is dropped. A command that fails, times out or prints nothing leaves the
 * built-in line, so a broken script never blanks the screen.
 *
 * The setting lives in the person's own settings (global or this project in the user's file), never in the
 * repository: it runs a command, so a cloned project must not be able to set it.
 */
import { spawn } from 'node:child_process';

export interface StatusLineData {
  readonly version: string;
  readonly sessionId: string;
  readonly model: string | null;
  readonly mode: string;
  readonly projectDir: string;
  readonly currentDir: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly costUsd: number | null;
}

/** The object the command reads: the names Claude Code's status line scripts already use where they exist. */
export function statusLineJson(data: StatusLineData): string {
  return JSON.stringify({
    version: data.version,
    session_id: data.sessionId,
    model: { id: data.model, display_name: data.model },
    permission_mode: data.mode,
    workspace: { project_dir: data.projectDir, current_dir: data.currentDir },
    cost: { total_cost_usd: data.costUsd },
    tokens: { input: data.inputTokens, output: data.outputTokens },
  });
}

export interface ExecResult {
  readonly code: number | null;
  readonly stdout: string;
}

export type StatusExec = (
  command: string,
  stdin: string,
  options: { readonly cwd: string; readonly timeoutMs: number },
) => Promise<ExecResult>;

const MAX_OUTPUT = 4_000;
const MAX_WIDTH = 400;

/** The first non-empty line, SGR colours kept, other control sequences and characters dropped. */
export function cleanStatusLine(stdout: string): string | null {
  const first = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '');
  if (first === undefined) return null;
  /* eslint-disable no-control-regex -- reason: these patterns exist to match terminal control characters */
  const cleaned = first
    // Keep ESC [ … m; remove any other escape sequence.
    .replaceAll(/\u001b\[([0-9;]*)m/g, '\u0000$1\u0001')
    .replaceAll(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replaceAll(/\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)?/g, '')
    .replaceAll(/[\u0000-\u0008\u000b-\u001f\u007f]/g, (char) => (char === '\u0000' || char === '\u0001' ? char : ''))
    .replaceAll(/\u0000([0-9;]*)\u0001/g, '\u001b[$1m');
  /* eslint-enable no-control-regex */
  const text = cleaned.length > MAX_WIDTH ? `${cleaned.slice(0, MAX_WIDTH)}\u001b[0m` : cleaned;
  return text === '' ? null : text;
}

/** Runs the command; the line to show, or null (failed, timed out, silent) to keep the built-in line. */
export async function renderStatusLine(
  command: string,
  data: StatusLineData,
  exec: StatusExec,
  timeoutMs = 2_000,
): Promise<string | null> {
  try {
    const result = await exec(command, statusLineJson(data), { cwd: data.currentDir, timeoutMs });
    return result.code === 0 ? cleanStatusLine(result.stdout) : null;
  } catch {
    return null;
  }
}

/** The real thing: a shell, the person's own environment, the output capped, killed at the deadline. */
export const shellExec: StatusExec = (command, stdin, options) =>
  new Promise((resolve) => {
    const child = spawn(command, { shell: true, cwd: options.cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    let stdout = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ code: null, stdout: '' });
    }, options.timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk.toString('utf8');
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: null, stdout: '' });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: stdout.slice(0, MAX_OUTPUT) });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(stdin);
  });

/** Keeps the last line per distinct input, runs one command at a time, and says when a new line is ready. */
export class StatusLineRunner {
  #key = '';
  #line: string | null = null;
  #running = false;
  #again: StatusLineData | null = null;

  readonly #command: string;
  readonly #exec: StatusExec;
  readonly #changed: () => void;

  constructor(command: string, exec: StatusExec, changed: () => void) {
    this.#command = command;
    this.#exec = exec;
    this.#changed = changed;
  }

  /** The custom line now (null: show the built-in one). */
  get line(): string | null {
    return this.#line;
  }

  update(data: StatusLineData): void {
    const key = statusLineJson(data);
    if (key === this.#key) return;
    this.#key = key;
    if (this.#running) {
      this.#again = data;
      return;
    }
    void this.#run(data);
  }

  async #run(data: StatusLineData): Promise<void> {
    this.#running = true;
    const line = await renderStatusLine(this.#command, data, this.#exec);
    this.#running = false;
    if (line !== this.#line) {
      this.#line = line;
      this.#changed();
    }
    const next = this.#again;
    this.#again = null;
    if (next !== null) await this.#run(next);
  }
}
