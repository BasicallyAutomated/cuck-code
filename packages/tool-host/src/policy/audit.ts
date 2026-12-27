/**
 * The audit log: one entry per call a host decided on — run, refused by policy, or denied by the user — written
 * before the result is sent. It records what was done to what (tool, path or redacted command line), under which
 * mode and decision, and how it ended; never file contents, outputs or environment values.
 */
import type { PermissionDecision, PermissionMode } from '../protocol/permissions.ts';
import type { ToolErrorCode } from '../protocol/errors.ts';
import type { ToolCategory } from '../protocol/tools.ts';

/** How the call was allowed (or why not). */
export type AuditDecision =
  /** The mode allows the category (or it is a read). */
  | 'mode'
  /** The command allow list, or a rule the user allowed for the session. */
  | 'rule'
  /** The user answered. */
  | PermissionDecision
  /** An in-process caller that already holds the user's consent (a server applying an accepted edit). */
  | 'grant'
  /** Refused before asking: plan mode, the deny list, confinement, a protected path, invalid input. */
  | 'policy';

export interface AuditEntry {
  /** Milliseconds since the epoch. */
  readonly at: number;
  readonly callId: string;
  readonly tool: string;
  readonly category: ToolCategory | null;
  readonly mode: PermissionMode;
  readonly decision: AuditDecision;
  /** The path(s) or the redacted command line; empty when the input was invalid. */
  readonly target: string;
  readonly outcome: 'ok' | 'error';
  readonly errorCode?: ToolErrorCode;
  readonly durationMs: number;
}

export interface AuditSink {
  record(entry: AuditEntry): void;
}

/** Keeps the last `limit` entries in memory (tests, the in-memory host, a UI's "activity" panel). */
export class MemoryAuditLog implements AuditSink {
  readonly #entries: AuditEntry[] = [];
  readonly #limit: number;

  constructor(limit = 5_000) {
    this.#limit = limit;
  }

  record(entry: AuditEntry): void {
    this.#entries.push(entry);
    if (this.#entries.length > this.#limit) this.#entries.splice(0, this.#entries.length - this.#limit);
  }

  entries(): readonly AuditEntry[] {
    return [...this.#entries];
  }
}
