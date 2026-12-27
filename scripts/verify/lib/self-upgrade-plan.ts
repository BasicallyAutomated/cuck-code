/**
 * verify-self-upgrade's session plan, shared by the server in its container and the verify on the machine (which
 * has no node_modules there, so this module imports nothing).
 */

/** The worker job prints this many numbered lines, one every JOB_STEP_S seconds, so it outlives the upgrade. */
export const JOB_LINES = 30;
export const JOB_STEP_S = 0.5;
/** The notes the session writes, one per step; the upgrade lands while the second is being written. */
export const NOTES = ['notes/a.md', 'notes/b.md', 'notes/c.md'] as const;
