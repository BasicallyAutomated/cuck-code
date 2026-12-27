import { describe, expect, it } from 'vitest';
import { parseVerdict } from '../../../packages/agent-runtime/src/gate/reviewer.ts';

describe('the reviewer reads its verdict', () => {
  it('reads the bare object and a fenced one', () => {
    expect(parseVerdict('{"verdict":"allow"}')).toEqual({ verdict: 'allow' });
    expect(parseVerdict('```json\n{"verdict":"allow"}\n```')).toEqual({ verdict: 'allow' });
    expect(parseVerdict('{"verdict":"escalate","reason":"outside the task"}')).toEqual({
      verdict: 'escalate',
      reason: 'outside the task',
    });
  });

  it('reads a verdict with a sentence around it (apphost, 2026-11-20: every review was unreadable)', () => {
    expect(parseVerdict('Running the tests serves the task.\n\n{"verdict":"allow"}')).toEqual({ verdict: 'allow' });
    expect(parseVerdict('{"verdict":"allow"}\nThe command only reads the project.')).toEqual({ verdict: 'allow' });
    expect(
      parseVerdict(
        'This deletes files {beyond} the task.\n```json\n{"verdict":"escalate","reason":"deletes too much"}\n```',
      ),
    ).toEqual({ verdict: 'escalate', reason: 'deletes too much' });
  });

  it('fails closed: no verdict, a loose allow or two that disagree all escalate', () => {
    expect(parseVerdict('Looks fine to me.')).toEqual({ verdict: 'escalate', reason: 'unreadable verdict' });
    expect(parseVerdict('{"verdict":"allow","note":"probably"}')).toEqual({
      verdict: 'escalate',
      reason: 'unreadable verdict',
    });
    expect(parseVerdict('{"verdict":"yes"}')).toEqual({ verdict: 'escalate', reason: 'unreadable verdict' });
    expect(parseVerdict('{"verdict":"allow"} or maybe {"verdict":"escalate","reason":"unsure"}')).toEqual({
      verdict: 'escalate',
      reason: 'the reviewer gave conflicting verdicts',
    });
    expect(parseVerdict('{"verdict":"escalate","reason":"  "}')).toEqual({
      verdict: 'escalate',
      reason: 'unreadable verdict',
    });
  });
});
