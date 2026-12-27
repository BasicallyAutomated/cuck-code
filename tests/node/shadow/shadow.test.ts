import { describe, expect, it } from 'vitest';
import {
  ShadowRefused,
  createAutomation,
  handleEvent,
  memoryShadowStore,
  promote,
  recordActual,
  report,
  verdictOf,
  type Effect,
  type ShadowDeps,
} from '../../../server/features/shadow/shadow.ts';

const open: Effect = { kind: 'task', target: 'triage' };
function make(): { deps: ShadowDeps; applied: Effect[][] } {
  const applied: Effect[][] = [];
  return {
    applied,
    deps: {
      store: memoryShadowStore(),
      effects: {
        apply: (_id, effects) => {
          applied.push([...effects]);
          return Promise.resolve();
        },
      },
      now: () => 1000,
    },
  };
}

describe('shadow mode', () => {
  it('a new automation decides but writes nothing', async () => {
    const { deps, applied } = make();
    expect((await createAutomation(deps, 'a', 'p')).mode).toBe('shadow');
    const out = await handleEvent(deps, 'a', 'e1', () => [open]);
    expect(out).toEqual({ applied: false, effects: [open] });
    expect(applied).toHaveLength(0);
  });
  it('reports would-have against actual', async () => {
    const { deps } = make();
    await createAutomation(deps, 'a', 'p');
    await handleEvent(deps, 'a', 'e1', () => [open]);
    await recordActual(deps, 'a', 'e1', [open]);
    await handleEvent(deps, 'a', 'e2', () => [open]);
    await recordActual(deps, 'a', 'e2', [{ kind: 'task', target: 'other' }]);
    await handleEvent(deps, 'a', 'e3', () => [open]);
    await recordActual(deps, 'a', 'e4', [open]);
    const r = await report(deps, 'a');
    expect(r.counts).toEqual({ same: 1, differs: 1, 'would-only': 1, 'actual-only': 1 });
    expect(r.agreement).toBe(0.25);
  });
  it('verdicts', () => {
    expect(verdictOf([], null)).toBe('same');
    expect(verdictOf([open], [open])).toBe('same');
  });
  it('only a person promotes, and only with something observed', async () => {
    const { deps, applied } = make();
    await createAutomation(deps, 'a', 'p');
    await expect(promote(deps, 'a', { kind: 'person', id: 'u' })).rejects.toBeInstanceOf(ShadowRefused);
    await handleEvent(deps, 'a', 'e1', () => [open]);
    for (const kind of ['session', 'automation', 'system'] as const) {
      await expect(promote(deps, 'a', { kind, id: 'x' })).rejects.toBeInstanceOf(ShadowRefused);
    }
    expect((await deps.store.get('a'))?.mode).toBe('shadow');
    const live = await promote(deps, 'a', { kind: 'person', id: 'u' });
    expect(live).toMatchObject({ mode: 'live', promotedBy: 'u' });
    await expect(promote(deps, 'a', { kind: 'person', id: 'u' })).rejects.toBeInstanceOf(ShadowRefused);
    await handleEvent(deps, 'a', 'e2', () => [open]);
    expect(applied).toHaveLength(1);
  });
});
