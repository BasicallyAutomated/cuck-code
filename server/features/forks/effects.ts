/**
 * What a recorded call did besides reading (A5.13), for the Forks view and a replay's "writes answered" count. A step
 * the gate let through as a read (`decision: 'read'`) is a read; otherwise the tool's effect by name, and a tool
 * outside the built-in folders (a written tool, an MCP server's) counts as one that runs something. It REPORTS only:
 * nothing here decides whether anything runs (a replay runs nothing at all).
 */
import type { Step, ToolEffect } from '@cuckcode/agent-runtime';

const BY_NAME: Readonly<Record<string, ToolEffect>> = {
  write_file: 'edit',
  edit_file: 'edit',
  run_command: 'execute',
  kill_process: 'execute',
  run_tests: 'execute',
  commit_changes: 'vcs',
  web_search: 'network',
  read_web_page: 'network',
  remember: 'memory',
  forget: 'memory',
};

/** The built-in tools that only read (the gate lets them through in every mode). */
const READS: ReadonlySet<string> = new Set([
  'read_file',
  'glob',
  'grep',
  'read_process_output',
  'wait_for_process',
  'get_test_job',
  'find_tools',
  'recall_memory',
]);

export const effectByName = (tool: string): ToolEffect | null =>
  READS.has(tool) ? null : (BY_NAME[tool] ?? 'execute');

export function effectOfStep(step: Extract<Step, { kind: 'tool' }>): ToolEffect | null {
  return step.decision === 'read' ? null : effectByName(step.call.name);
}

/** A name's effect as the recording shows it: a read if every recorded call of it was a read. */
export function effectsOfRecording(
  steps: readonly Extract<Step, { kind: 'tool' }>[],
): (tool: string) => ToolEffect | null {
  const effects = new Map<string, ToolEffect | null>();
  for (const step of steps) {
    const effect = effectOfStep(step);
    if (effect !== null || !effects.has(step.call.name)) effects.set(step.call.name, effect);
  }
  return (tool) => (effects.has(tool) ? (effects.get(tool) ?? null) : effectByName(tool));
}
