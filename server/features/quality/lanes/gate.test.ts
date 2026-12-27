/**
 * Lane GATE's server parsers (A5.44; ./gate.ts): Python through the machine's interpreter. A broken file names its
 * line; a good one parses; with no interpreter the answer is "cannot tell" (never a refusal on a check that did not
 * run). The wiring gives the syntax gate, with Python added to the runtime's parsers.
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { gateQuality, pythonParser } from './gate.ts';

const hasPython = ((): boolean => {
  try {
    execFileSync(process.platform === 'win32' ? 'py' : 'python3', ['-c', 'pass'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe('the Python parser', () => {
  const signal = new AbortController().signal;
  it.runIf(hasPython)('names the line of a syntax error and passes good code', async () => {
    expect(await pythonParser.parse('a.py', 'def f():\n    return 1\n', signal)).toBeNull();
    const problem = await pythonParser.parse('a.py', 'def f(:\n    return 1\n', signal);
    expect(problem).not.toBeNull();
    expect(problem === 'unavailable' ? 0 : problem?.line).toBe(1);
    expect(pythonParser.handles('pkg/mod.pyi')).toBe(true);
    expect(pythonParser.handles('a.ts')).toBe(false);
    // Every refusal names the Python that judged it.
    expect(problem === 'unavailable' ? '' : problem?.message).toMatch(/judged by Python 3\.\d+/);
  });

  it.runIf(hasPython)('modern syntax is never refused for being newer than an old interpreter', async () => {
    // `match` (3.10), `type` aliases and PEP 695 generics (3.12): the newest interpreter here parses them, and an
    // interpreter too old for them answers "cannot tell" (buildbox's python3 is 3.9). Never a refusal.
    const modern = [
      'type Pair[T] = tuple[T, T]',
      'def first[T](pair: Pair[T]) -> T:',
      '    match pair:',
      '        case (a, _):',
      '            return a',
      '',
    ].join('\n');
    expect(await pythonParser.parse('m.py', modern, signal)).not.toEqual(expect.objectContaining({ line: 1 }));
    const answer = await pythonParser.parse('m.py', modern, signal);
    expect(answer === null || answer === 'unavailable').toBe(true);
  });

  it('the lane gives the syntax gate and nothing else', () => {
    const wiring = gateQuality({} as never, {} as never);
    expect(Object.keys(wiring)).toEqual(['syntaxGate']);
  });
});
