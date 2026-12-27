/** What the learner reads of a turn's tool calls: failed calls and their fixes, never output, secrets redacted. */
import { describe, expect, it } from 'vitest';
import type { Step } from '@cuckcode/agent-runtime';
import { ERROR_CHARS, turnTools } from './tool-lines.ts';

const tool = (index: number, input: unknown, outcome: Extract<Step, { kind: 'tool' }>['outcome']): Step => ({
  kind: 'tool',
  index,
  call: { id: `c${String(index)}`, name: 'run_on_machine', input },
  outcome,
  decision: 'mode',
  durationMs: 1,
});

describe('turnTools', () => {
  it('names a failed call, its mode and its error, then the retry that worked and what changed', () => {
    const lines = turnTools({
      steps: [
        tool(
          0,
          { machineId: 'm_a', command: 'secret-command' },
          { ok: false, reason: 'failed', message: 'needs root' },
        ),
        tool(
          1,
          { machineId: 'm_a', command: 'secret-command', shell: true },
          {
            ok: true,
            value: { exitCode: 0, output: 'PRIVATE OUTPUT' },
          },
        ),
      ],
    });
    expect(lines.lines).toEqual([
      '(tool failed: run_on_machine on m_a [mode tool]: failed: needs root)',
      '(tool worked: run_on_machine on m_a [mode shell, shell=true] after it failed; changed: shell=true)',
    ]);
    expect(lines.lines.join('\n')).not.toMatch(/secret-command|PRIVATE OUTPUT/);
    expect(lines.machineIds).toEqual(['m_a']);
    expect(lines.tools).toEqual(['run_on_machine']);
  });

  it('a person’s or the gate’s refusal is not a lesson; a non-zero exit is a failure; long errors are cut', () => {
    const out = turnTools({
      steps: [
        tool(
          0,
          { machineId: 'm_a' },
          {
            ok: false,
            reason: 'refused',
            message: 'denied',
            refusal: { ruleId: 'mode', rule: 'ask first', needs: 'approval' },
          },
        ),
        tool(1, { machineId: 'm_a' }, { ok: true, value: { exitCode: 127 } }),
        tool(2, { machineId: 'm_a' }, { ok: false, reason: 'failed', message: 'e'.repeat(1000) }),
      ],
    });
    expect(out.lines[0]).toBe('(tool failed: run_on_machine on m_a [mode tool]: exit code 127)');
    expect(out.lines).toHaveLength(2);
    expect((out.lines[1] ?? '').length).toBeLessThan(ERROR_CHARS + 80);
  });

  it('redacts a secret in an error', () => {
    const token = `ghp_${'Zx9'.repeat(12)}`;
    const out = turnTools({
      steps: [tool(0, { machineId: 'm_a' }, { ok: false, reason: 'failed', message: `bad token ${token}` })],
    });
    expect(out.lines.join('\n')).not.toContain(token);
  });
});
