/**
 * The reviewer's screen for network hardware (A6.2; DESIGN § Phases 6: "the reviewer always escalates writes here in
 * `auto`"). A write to a router, a NAS or a hypervisor goes to a PERSON in `auto`, every time, whatever the reviewer's
 * model would have said: a screen runs before any model and cannot be talked round (../../gate/reviewer.ts). The same
 * holds for opening a write lease, which is what lets those writes happen.
 *
 * Reads (`ssh_read`) are read-only tools and never reach the reviewer: a read runs without asking, in every mode.
 */
import type { ReviewRequest } from '../../ports.ts';

/** The tool that sends a write to an SSH target. */
export const SSH_WRITE_TOOL = 'ssh_run';
/** The tool that opens a lease; its target line starts with the level (`write lease on …`). */
export const SSH_LEASE_TOOL = 'open_ssh_lease';

export const NETWORK_WRITE_REASON =
  'a write to network hardware (an SSH target) always goes to a person in auto mode; the reviewer never allows it';

/** Escalates every SSH write and every request for a write lease; null for anything else. */
export function networkWriteScreen(request: ReviewRequest): string | null {
  const { tool, target } = request.action;
  if (tool === SSH_WRITE_TOOL) return `${NETWORK_WRITE_REASON}: ${target.slice(0, 120)}`;
  if (tool === SSH_LEASE_TOOL && target.startsWith('write ')) return `${NETWORK_WRITE_REASON} (a write lease)`;
  return null;
}
