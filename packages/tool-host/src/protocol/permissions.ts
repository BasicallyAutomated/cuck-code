/**
 * Permission modes and decisions (the policy itself: ../policy/gate.ts).
 *
 * | Mode          | read    | edit    | execute | vcs     |
 * | ------------- | ------- | ------- | ------- | ------- |
 * | `plan`        | allowed | denied  | denied  | denied  |
 * | `ask`         | allowed | ask     | ask     | ask     |
 * | `acceptEdits` | allowed | allowed | ask     | ask     |
 * | `auto`        | allowed | ask     | ask     | ask     |
 * | `bypass`      | allowed | allowed | allowed | allowed |
 *
 * `auto` (protocol 1.2) is `ask` as far as a host is concerned: every non-read action becomes a `permission.request`.
 * The difference lives in the CONTROLLER: in `auto` the agent runtime hands each request to its reviewer first
 * (`ReviewerPort` in @cuckcode/agent-runtime), which answers `allow_once` or escalates the request to the person, and
 * fails closed (a timeout, an error or an unreadable verdict escalates). So a host never trusts a model's verdict on
 * its own, and a host without a reviewer-aware controller behaves exactly as in `ask`.
 *
 * `bypass` is opt-in per host (`allowBypass`); without it, switching to it fails. In every mode the root
 * confinement, the protected paths and the command deny list still apply. "Ask" means the host asks its
 * controller (a `permission.request` frame, or the in-process `ask` callback); without one, it denies.
 */
import type { ToolCategory, ToolName } from './tools.ts';

export const PERMISSION_MODES = ['ask', 'acceptEdits', 'plan', 'auto', 'bypass'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

/** The answers to a permission request. */
export const PERMISSION_DECISIONS = ['allow_once', 'allow_session', 'deny'] as const;
export type PermissionDecision = (typeof PERMISSION_DECISIONS)[number];

/** Why an action was refused (`details.reason` of a `permission_denied` error). */
export type DenialReason = 'plan_mode' | 'user' | 'no_prompt';

/** The categories a request can be about (`read` never asks, `session` follows its terminal). */
export type AskableCategory = Exclude<ToolCategory, 'read' | 'session'>;

/** What the controller is asked to decide: enough to show the user, never file contents beyond a diff. */
export interface PermissionRequest {
  readonly requestId: string;
  /** The call it is about. */
  readonly callId: string;
  readonly tool: ToolName;
  readonly category: AskableCategory;
  /** The file (edit), or the command (execute), or the branch / commit message (vcs): one line. */
  readonly target: string;
  /** `execute`: the working directory. */
  readonly cwd?: string;
  /**
   * What "allow for this session" would allow from now on: `edit` → every edit; `execute` → commands that start
   * with this prefix (e.g. `pnpm test`); `vcs` → this tool.
   */
  readonly sessionRule: string;
  readonly options: readonly PermissionDecision[];
}

export function isPermissionMode(value: unknown): value is PermissionMode {
  return typeof value === 'string' && (PERMISSION_MODES as readonly string[]).includes(value);
}

export function isPermissionDecision(value: unknown): value is PermissionDecision {
  return typeof value === 'string' && (PERMISSION_DECISIONS as readonly string[]).includes(value);
}
