/** A2.27: a tripwire fires at the step boundary when its glob is touched, and never otherwise. */
import {
  atStepBoundary,
  tripwireFires,
  tripwireNotice,
  validateTripwire,
  type BoundaryCall,
  type Tripwire,
} from '@cuckcode/agent-runtime';
import { describe, expect, it } from 'vitest';

const wire = (trigger: Tripwire['trigger'], id = 't1'): Tripwire => ({
  id,
  projectId: 'p',
  trigger,
  memoryId: 'm1',
  createdAt: 1,
});
const call = (paths: string[], tool = 'write_file', target = paths[0] ?? ''): BoundaryCall => ({ tool, paths, target });

describe('when a tripwire fires', () => {
  it('fires when a call touches a path under its glob', () => {
    const t = wire({ pathGlob: 'server/core/db/**' });
    expect(tripwireFires(t, [call(['server/core/db/pool.ts'])])).toBe(true);
    expect(tripwireFires(t, [call(['server/core/db/deep/er/x.ts'])])).toBe(true);
  });

  it('never fires for a path outside its glob, a lookalike folder, or an escape', () => {
    const t = wire({ pathGlob: 'server/core/db/**' });
    for (const path of [
      'server/core/dbx/pool.ts',
      'server/core/pool.ts',
      'x/server/core/db/pool.ts',
      '../server/core/db/pool.ts',
      '',
    ]) {
      expect(tripwireFires(t, [call([path])]), path).toBe(false);
    }
    expect(tripwireFires(t, [])).toBe(false);
    expect(tripwireFires(t, [call([])])).toBe(false);
  });

  it('every field must match: a path in the glob with the wrong tool does not fire', () => {
    const t = wire({ pathGlob: 'a/**', toolName: 'git.commit' });
    expect(tripwireFires(t, [call(['a/x.ts'], 'write_file')])).toBe(false);
    expect(tripwireFires(t, [call(['a/x.ts'], 'git.commit')])).toBe(true);
  });

  it('a pattern matches a command line; a bad or oversized one never fires and is reported, not thrown', () => {
    expect(tripwireFires(wire({ pattern: '^rm -rf' }), [call([], 'run_command', 'rm -rf build')])).toBe(true);
    expect(tripwireFires(wire({ pattern: '^rm -rf' }), [call([], 'run_command', 'ls')])).toBe(false);
    const broken = wire({ pattern: '(' });
    expect(tripwireFires(broken, [call([], 'x', '(')])).toBe(false);
    expect(validateTripwire(broken)).toMatch(/regular expression/);
    expect(validateTripwire(wire({ pattern: 'a'.repeat(201) }))).not.toBeNull();
  });

  it('a trigger with nothing to watch never fires', () => {
    const empty = wire({});
    expect(validateTripwire(empty)).toMatch(/needs/);
    expect(tripwireFires(empty, [call(['anything'])])).toBe(false);
  });
});

describe('the step boundary', () => {
  it('fires each tripwire once per session and remembers it', () => {
    const wires = [wire({ pathGlob: 'a/**' }, 'a'), wire({ pathGlob: 'b/**' }, 'b')];
    const first = atStepBoundary(wires, [call(['a/x.ts'])], new Set());
    expect(first.fire.map((t) => t.id)).toEqual(['a']);
    const second = atStepBoundary(wires, [call(['a/y.ts']), call(['b/z.ts'])], first.fired);
    expect(second.fire.map((t) => t.id)).toEqual(['b']);
    expect(atStepBoundary(wires, [call(['c/none.ts'])], second.fired).fire).toEqual([]);
  });

  it('a step that touched nothing fires nothing and leaves the fired set alone', () => {
    const fired = new Set(['a']);
    expect(atStepBoundary([wire({ pathGlob: '**' })], [], fired)).toEqual({ fire: [], fired });
  });

  it('puts the memory in front of the model, labelled as project memory', () => {
    expect(tripwireNotice(wire({ pathGlob: 'a/**' }), '  This is the single sink for X.  ')).toBe(
      '[project memory m1, surfaced because you touched what it guards]\nThis is the single sink for X.',
    );
  });
});
