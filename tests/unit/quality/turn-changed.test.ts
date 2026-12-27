/**
 * Whether a turn may have changed its tree (packages/agent-runtime/src/checks/turn-changed.ts), which decides whether
 * the hygiene stop gates (the diff cap, duplication) read it at all. 2026-11-29: a local Qwen answered a
 * question after one read-only `list_my_projects`, and the diff cap sent it back over earlier turns' uncommitted work.
 */
import { describe, expect, it } from 'vitest';
import type { Step } from '@cuckcode/agent-runtime';
import { changedTheTree } from '../../../packages/agent-runtime/src/checks/turn-changed.ts';

type ToolStep = Extract<Step, { kind: 'tool' }>;

const tool = (index: number, name: string, decision: ToolStep['decision'], ok = true): Step => ({
  kind: 'tool',
  index,
  call: { id: `c${String(index)}`, name, input: {} },
  outcome: ok ? { ok: true, value: {} } : { ok: false, reason: 'failed', message: 'exit 1' },
  decision,
  durationMs: 1,
});

describe('a turn that may have changed its tree', () => {
  it('a turn of read-only calls changed nothing', () => {
    expect(
      changedTheTree({
        changedPaths: [],
        steps: [tool(1, 'list_my_projects', 'read'), tool(2, 'read_file', 'read'), tool(3, 'grep', 'read')],
      }),
    ).toBe(false);
  });

  it('a shell command or another tool that can write may have, and so may an edit', () => {
    expect(changedTheTree({ changedPaths: [], steps: [tool(1, 'run_command', 'mode')] })).toBe(true);
    expect(changedTheTree({ changedPaths: [], steps: [tool(1, 'run_command', 'person')] })).toBe(true);
    expect(changedTheTree({ changedPaths: ['src/a.ts'], steps: [] })).toBe(true);
  });

  it('a call that failed or was refused changed nothing', () => {
    expect(changedTheTree({ changedPaths: [], steps: [tool(1, 'run_command', 'mode', false)] })).toBe(false);
  });
});
