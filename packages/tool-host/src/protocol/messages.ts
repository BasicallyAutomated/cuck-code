/**
 * The wire: JSON messages between a CLIENT (the controller: the CLI, the app, a sandbox backend) and a HOST (what
 * runs the tools). One message per line over stdio (NDJSON, UTF-8, `\n`-terminated), or one per text frame over
 * a WebSocket. Every message has a `type`; unknown types are answered with a `protocol_error` and otherwise
 * ignored (a newer minor may add some).
 *
 *   client → host: hello · call · cancel · permission.reply · shutdown
 *   host → client: hello · event · result · permission.request · pty.output · pty.exit · error
 *
 * Order: the client's `hello` first; the host answers its `hello` (or an `error` with `protocol_error` and
 * closes). Calls may overlap; each ends with exactly one `result` with its id, after any `event`s for it. A
 * `cancel` for a call in flight ends it promptly with `cancelled` (commands: an ok result with
 * `termination: 'cancelled'`); a cancel for an unknown or finished id is ignored. While a call waits for a
 * `permission.reply`, its timeout does not run.
 */
import type { ToolError } from './errors.ts';
import type { HostLimits } from './limits.ts';
import type { CapabilityReport, IdleReport } from './machine.ts';
import type { WorkerFrame13Type } from './worker-frames.ts';
import type { PermissionDecision, PermissionMode, PermissionRequest } from './permissions.ts';
import type { CallEvent, EnforcementReport, HostEvent, ToolName } from './tools.ts';

export interface ClientHello {
  readonly type: 'hello';
  /** `major.minor` the client speaks. */
  readonly protocol: string;
  readonly client: { readonly name: string; readonly version: string };
}

export interface CallMessage {
  readonly type: 'call';
  readonly id: string;
  readonly tool: string;
  readonly input: unknown;
  /** Overrides the tool's default timeout (within the host's maximum). */
  readonly timeoutMs?: number;
}

export interface CancelMessage {
  readonly type: 'cancel';
  readonly id: string;
}

export interface PermissionReplyMessage {
  readonly type: 'permission.reply';
  readonly requestId: string;
  readonly decision: PermissionDecision;
}

export interface ShutdownMessage {
  readonly type: 'shutdown';
}

export type ClientMessage = ClientHello | CallMessage | CancelMessage | PermissionReplyMessage | ShutdownMessage;

export interface HostInfo {
  readonly name: string;
  readonly version: string;
  /** `linux`, `darwin`, `win32`, or `memory` for the in-memory host. */
  readonly platform: string;
}

export interface HostHello {
  readonly type: 'hello';
  readonly protocol: string;
  readonly host: HostInfo;
  /** The tools this host runs (a subset of TOOL_NAMES). */
  readonly tools: readonly ToolName[];
  readonly limits: HostLimits;
  readonly permissionMode: PermissionMode;
  /** Protocol 1.2: how firmly this machine can cap a job, per resource; absent = not probed (treat as `weak`). */
  readonly enforcement?: EnforcementReport;
  /** Protocol 1.3: whether the machine's person is away (A3.16); absent = not reported (never "idle"). */
  readonly idle?: IdleReport;
  /** Protocol 1.3: the machine's hardware and system for placement (A3.17); absent = not reported. */
  readonly capabilities?: CapabilityReport;
  /** Protocol 1.3: the 1.3 worker frames this peer serves (./negotiate.ts); absent = none. */
  readonly frames?: readonly WorkerFrame13Type[];
}

export interface EventMessage {
  readonly type: 'event';
  readonly id: string;
  readonly event: CallEvent;
}

export type ResultMessage =
  | { readonly type: 'result'; readonly id: string; readonly ok: true; readonly output: unknown }
  | { readonly type: 'result'; readonly id: string; readonly ok: false; readonly error: ToolError };

export interface PermissionRequestMessage {
  readonly type: 'permission.request';
  readonly request: PermissionRequest;
}

/** Terminal output and exit (HostEvent with `type` for `kind`). */
export type HostEventMessage =
  | { readonly type: 'pty.output'; readonly ptyId: string; readonly data: string }
  | { readonly type: 'pty.exit'; readonly ptyId: string; readonly exitCode: number | null };

export function hostEventMessage(event: HostEvent): HostEventMessage {
  return event.kind === 'pty.output'
    ? { type: 'pty.output', ptyId: event.ptyId, data: event.data }
    : { type: 'pty.exit', ptyId: event.ptyId, exitCode: event.exitCode };
}

/** A problem with the connection itself (not one call): a bad frame, a version mismatch. */
export interface ErrorMessage {
  readonly type: 'error';
  readonly error: ToolError;
}

export type HostMessage =
  HostHello | EventMessage | ResultMessage | PermissionRequestMessage | HostEventMessage | ErrorMessage;
