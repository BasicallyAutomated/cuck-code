/**
 * The outside engines on this machine (accounts phase 5, 2026-12-01). Claude Code, Codex and OpenCode run their own program here as the app's user, with
 * tools of their own (a shell among them), and a local session's engine is not confined (only a paired peer's is, at
 * that machine's Sandbox: ../engines/confined.ts, which needs a per-peer state folder, the provider's egress and the
 * permission bridge wired for it). So they are this app's admins' only: anyone else is refused with the reason when a
 * session would go on one, open in its own terminal (Claude Code's, or this app's CLI on this machine), run Claude
 * Code's Ultrareview, or start a turn on one; their crew's subagents run on this app's own agent, in the sandbox.
 */
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import { forbidden } from '../../core/errors.ts';

export const OUTSIDE_ENGINE_REFUSED =
  'Only this app’s admins run an outside engine on this machine (Claude Code, Codex, OpenCode, or a session in its own terminal): nothing confines its own tools here. This app’s own agent works in the sandbox.';

/** Throws 403 `OUTSIDE_ENGINE_REFUSED` unless `principal` is one of this app's admins. */
export function refuseOutsideEngine(principal: Principal): void {
  if (!isServerAdmin(principal)) throw forbidden(OUTSIDE_ENGINE_REFUSED);
}
