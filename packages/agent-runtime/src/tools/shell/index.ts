/**
 * The `shell` folder (A2.12): `run_command` (one command, its output returned, or started in the BACKGROUND), and the
 * tools that follow a background process: `read_process_output` (by byte offset, so a reader that returns later sees
 * exactly what it missed), `wait_for_process` (blocks until it exits, prints a matching line, or a timeout: the host
 * wakes it on the event, so nobody sleep-polls) and `kill_process` (the whole process tree). A background process belongs to the tool
 * host, not to the turn: it keeps running when the turn ends, and a later turn reads it with the id it was given.
 * The host's gate decides every start; its deny list and scrubbed environment apply to both kinds. With round two's
 * runner output on (./output.ts), long output comes back as a summary, ERROR lines and a log file.
 */
import { defineTool, defineToolSet, type AgentToolResult } from '../types.ts';
import { hostCall } from '../shared/host-call.ts';
import { f, object } from '../shared/schema.ts';
import { FOREGROUND_GRACE_MS, runForeground } from './foreground.ts';
import { processExitSeen, watchProcessExit } from './exits.ts';
import { shapeCommandOutput } from './output.ts';
import { withoutTrailingAmpersand } from './trailing-background.ts';

const runInput = object({
  command: f.string(
    'The shell command line to run (bash on Linux and macOS where installed, else sh; cmd on Windows).',
    { min: 1, max: 20_000 },
  ),
  cwd: f.string('A folder inside the project to run it in (default the project root).').optional(),
  timeout_ms: f
    .integer('Stop the command after this long (default 2 minutes, at most 10 minutes). Ignored with background.', {
      min: 1,
      max: 600_000,
    })
    .optional(),
  background: f
    .boolean(
      'Start it and return at once with a process id, for a server, a watcher or a long build. Read its output later with read_process_output and stop it with kill_process.',
    )
    .optional(),
  label: f.string('A short name for a background process ("vite dev server").', { max: 100 }).optional(),
});

const readInput = object({
  process_id: f.string('The id run_command returned for the background process.', { min: 1, max: 200 }),
  offset: f
    .integer('Byte offset to read from. Use the nextOffset of your last read (0 = from the start of what is kept).', {
      min: 0,
    })
    .optional(),
  limit: f.integer('At most this many bytes.', { min: 1 }).optional(),
});

/** `proc.wait`'s own default and cap (the tool host's DEFAULT_PROC_WAIT_MS and MAX_PROC_WAIT_MS; types only from there). */
const DEFAULT_PROC_WAIT_MS = 120_000;
const MAX_PROC_WAIT_MS = 300_000;

const waitInput = object({
  process_id: f.string('The id run_command returned for the background process.', { min: 1, max: 200 }),
  until: f
    .string(
      'Also return as soon as a line of its output matches this regular expression (JavaScript syntax), e.g. ' +
        '"ready|listening on|error". Lines printed before this call count too, unless you pass `offset`.',
      { min: 1, max: 1_000 },
    )
    .optional(),
  offset: f
    .integer('Look for `until` only from this byte offset (the nextOffset of your last read or wait).', { min: 0 })
    .optional(),
  timeout_ms: f
    .integer(
      `Return after this long at the latest (default ${String(DEFAULT_PROC_WAIT_MS / 1000)} s, at most ` +
        `${String(MAX_PROC_WAIT_MS / 1000)} s); wait again if it is still running.`,
      { min: 1, max: MAX_PROC_WAIT_MS },
    )
    .optional(),
});

const killInput = object({
  process_id: f.string('The id run_command returned for the background process.', { min: 1, max: 200 }),
});

const listInput = object({
  port: f
    .integer('Only processes listening on this TCP port ("what holds 5173?").', { min: 1, max: 65_535 })
    .optional(),
  name: f
    .string('Only processes whose command line contains this text (case-insensitive).', { min: 1, max: 200 })
    .optional(),
});

/** How long a background start is watched for an immediate exit before it is reported as running. */
const BACKGROUND_SETTLE_MS = 1_000;

export const toolset = defineToolSet('shell', () => [
  defineTool({
    name: 'run_command',
    description:
      'Runs a shell command in the project and returns its exit code and output (stdout and stderr, each capped; the ' +
      'tail may be cut and `truncated` says so); its output shows live on the turn while it runs. With `timeout_ms` set, a ' +
      'command that runs past it is stopped. Without `timeout_ms`, one still running after ' +
      `${String(FOREGROUND_GRACE_MS / 1000)} s is NOT waited for: it is left running in the background and the answer is ` +
      '`{ still_running: true, processId, outputSoFar, nextOffset }` (read on with read_process_output, stop it with ' +
      'kill_process). So start a server or a watcher with `background: true`, and give a long build `timeout_ms` (a ' +
      'process left behind with a trailing `&` ends with its command in the sandbox, so a trailing `&` is run as ' +
      '`background: true`). With ' +
      '`background: true` it starts and returns a `processId` at once; it keeps running after this turn ends, and when ' +
      'it ends you are told at your next step. To wait for one, call wait_for_process (its exit, or a line such as ' +
      '"ready"), never sleep commands or repeated read_process_output calls. It does NOT see secrets in the ' +
      'host environment, and dangerous commands are refused in every mode. Prefer read_file/grep/glob to cat/grep/find. ' +
      'Double-quote every path (spaces, brackets: "app/[locale]/page.tsx"). Write a multi-line script to a file with ' +
      'the write tool and run that, instead of a heredoc; use node -e only for one-liners (no top-level await).',
    input: runInput.schema,
    inputJsonSchema: runInput.json,
    readOnly: false,
    effect: 'execute',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.command,
    async execute(context, input): Promise<AgentToolResult<unknown>> {
      // A command ending in a bare `&` would die with the call's shell: it runs as a background process instead.
      const detached = input.background === true ? null : withoutTrailingAmpersand(input.command);
      // Plan mode runs a read-only command and waits for it; it starts nothing that keeps running.
      if (context.session.mode === 'plan' && (input.background === true || detached !== null))
        return {
          ok: false,
          reason: 'refused',
          message:
            'Plan mode runs read-only commands in the foreground only: run it without background (or a trailing &)',
        };
      if (input.background === true || detached !== null) {
        const spawned = await hostCall(context, 'proc.spawn', {
          command: detached ?? input.command,
          ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
          ...(input.label === undefined ? {} : { label: input.label }),
        });
        if (!spawned.ok) return spawned;
        // A command that dies at once (a missing program, a port in use) says so now, with its output, instead of
        // "running in the background" (2026-11-26: `python3 -m http.server` exited 127 and the agent found out two
        // calls later).
        await new Promise((resolve) => setTimeout(resolve, BACKGROUND_SETTLE_MS));
        const early = await hostCall(context, 'proc.read', { procId: spawned.value.procId, offset: 0 });
        if (early.ok && early.value.state !== 'running') {
          return {
            ok: false,
            reason: 'failed',
            message: `it exited at once (exit code ${String(early.value.exitCode)}), so nothing is running in the background. Its output: ${early.value.data.slice(-2000) || '(none)'}`,
          };
        }
        // Its end is told at a step boundary without the agent asking (./exits.ts).
        watchProcessExit(context.session.id, spawned.value.procId, detached ?? input.command);
        return {
          ok: true,
          value: {
            processId: spawned.value.procId,
            note: `${detached === null ? '' : 'the trailing `&` was taken as background: true (a process left behind with `&` ends with its call), so it was started that way; '}running in the background (still alive after a second); wait_for_process waits for its exit or a line (never sleep-poll), read_process_output reads it by offset, kill_process stops it; you are told at your next step when it ends`,
            ...(early.ok && early.value.data !== '' ? { outputSoFar: early.value.data.slice(-2000) } : {}),
          },
        };
      }
      // Followed, streamed onto the turn, and left running in the background past its grace (./foreground.ts).
      const ran = await runForeground(context, input);
      if (!ran.ok) return ran;
      if ('still_running' in ran.value) {
        watchProcessExit(context.session.id, ran.value.processId, input.command);
        return { ok: true, value: ran.value };
      }
      const { exitCode, signal, termination, stdout, stderr, truncated, durationMs } = ran.value;
      const answer = { exitCode, signal, termination, stdout, stderr, truncated, durationMs };
      // Round two's runner output (./output.ts): long output as a summary, ERROR lines and a log file, when on.
      return {
        ok: true,
        value: await shapeCommandOutput(context.ports, context.session, input.command, answer),
      };
    },
  }),
  defineTool({
    name: 'read_process_output',
    description:
      'Reads the output of a background process (started with run_command background) from a byte offset: pass the ' +
      '`nextOffset` of your last read to get only what is new. `dropped` > 0 means older output fell out of the buffer ' +
      'before you read it. `state` says running, exited (with `exitCode`) or killed. It does not wait: to wait for its ' +
      'exit or for a line, call wait_for_process once instead of reading again and again.',
    input: readInput.schema,
    inputJsonSchema: readInput.json,
    readOnly: true,
    effect: 'execute',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.process_id,
    async execute(context, input) {
      const read = await hostCall(context, 'proc.read', {
        procId: input.process_id,
        ...(input.offset === undefined ? {} : { offset: input.offset }),
        ...(input.limit === undefined ? {} : { limit: input.limit }),
      });
      if (!read.ok) return read;
      const { data, offset, nextOffset, dropped, state, exitCode } = read.value;
      if (state !== 'running') processExitSeen(context.session.id, input.process_id);
      return { ok: true, value: { data, offset, nextOffset, dropped, state, exitCode } };
    },
  }),
  defineTool({
    name: 'wait_for_process',
    description:
      'Waits for a background process (started with run_command background, or left running past its grace) and ' +
      'returns when it EXITS, when a line of its output matches `until`, or at `timeout_ms`, whichever is first: ' +
      '`reason` (exited, matched or timeout), `state`, `exitCode`, the `matched` line, the `tail` of its output and ' +
      '`nextOffset`. The process itself wakes it, so use it instead of sleep commands or repeated ' +
      'read_process_output calls: for a server, `until: "ready|listening|error"`; for a build or a test run, no ' +
      '`until` (its exit). On `timeout` it is still running: wait again, read it, or kill it.',
    input: waitInput.schema,
    inputJsonSchema: waitInput.json,
    readOnly: true,
    effect: 'execute',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.process_id,
    async execute(context, input) {
      const waited = await hostCall(context, 'proc.wait', {
        procId: input.process_id,
        ...(input.until === undefined ? {} : { until: input.until }),
        ...(input.offset === undefined ? {} : { offset: input.offset }),
        ...(input.timeout_ms === undefined ? {} : { timeoutMs: input.timeout_ms }),
      });
      if (!waited.ok) return waited;
      const { reason, state, exitCode, matched, nextOffset, tail, waitedMs } = waited.value;
      if (state !== 'running') processExitSeen(context.session.id, input.process_id);
      return { ok: true, value: { reason, state, exitCode, matched, nextOffset, tail, waitedMs } };
    },
  }),
  defineTool({
    name: 'kill_process',
    description:
      'Stops a background process AND everything it started (its whole process tree). Safe to call on one that already ' +
      'ended. It cannot stop a process this session did not start.',
    input: killInput.schema,
    inputJsonSchema: killInput.json,
    readOnly: false,
    effect: 'execute',
    tier: 1,
    gatedBy: 'host',
    target: (input) => input.process_id,
    async execute(context, input) {
      const killed = await hostCall(context, 'proc.kill', { procId: input.process_id, tree: true });
      if (killed.ok) processExitSeen(context.session.id, input.process_id);
      return killed.ok ? { ok: true, value: killed.value } : killed;
    },
  }),
  defineTool({
    name: 'list_processes',
    description:
      'Lists the processes running on the machine (pid, command line, and the TCP ports each listens on), read-only: ' +
      'use it to see what holds a port or whether a server is already running. Filter with `port` or `name`. It never ' +
      'stops anything, and kill_process still only stops background processes this session started.',
    input: listInput.schema,
    inputJsonSchema: listInput.json,
    readOnly: true,
    effect: 'execute',
    tier: 1,
    gatedBy: 'host',
    target: (input) => (input.port === undefined ? (input.name ?? '.') : String(input.port)),
    async execute(context, input) {
      const listed = await hostCall(context, 'proc.list', {
        ...(input.port === undefined ? {} : { port: input.port }),
        ...(input.name === undefined ? {} : { name: input.name }),
      });
      return listed.ok ? { ok: true, value: listed.value } : listed;
    },
  }),
]);
