/**
 * The traces module placed `'off'` in config/workbench.ts: the lab feature never lists it, so the app has no route,
 * Lab section or command for it, and its code is not reachable.
 */
import { describe, expect, it, vi } from 'vitest';
import { APP_FEATURES } from '../../../../src/app/features/registry.ts';
import { LAB_MODULES } from '../../../../src/features/lab/modules.ts';

vi.mock('../../../../config/workbench.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../config/workbench.ts')>();
  return { ...actual, WORKBENCH: { ...actual.WORKBENCH, traces: 'off' } };
});

describe('the traces module placed off', () => {
  it('is not contributed', () => {
    expect(LAB_MODULES.map((module) => module.id)).not.toContain('traces');
  });

  it('leaves no route, Lab section or command', () => {
    expect(APP_FEATURES.workbench.map((placed) => placed.module.id)).not.toContain('traces');
    expect(APP_FEATURES.routes.map((route) => route.id)).not.toContain('traces');
    expect(APP_FEATURES.commands.map((command) => command.id)).not.toContain('traces.goTo');
  });
});
