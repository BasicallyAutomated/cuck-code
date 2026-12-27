/**
 * The memory module placed `'off'` in config/workbench.ts: the agents feature never lists it, so the app has no
 * route, nav entry, command or link for it, and its code is not reachable. Settings' simple memory section
 * (capability `agents.memory`) stays: it is every user's, not the module.
 */
import { describe, expect, it, vi } from 'vitest';
import { APP_FEATURES } from '../../../../src/app/features/registry.ts';
import { AGENT_MODULES } from '../../../../src/features/agents/modules.ts';
import { manageMemoryPath } from '../../../../src/features/agents/settings/memory-link.ts';

vi.mock('../../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../../setup/capabilities.ts')).withSwitches(importOriginal, { agents: { memory: true } }),
);

vi.mock('../../../../config/workbench.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../config/workbench.ts')>();
  return { ...actual, WORKBENCH: { ...actual.WORKBENCH, memory: 'off' } };
});

describe('the memory module placed off', () => {
  it('is not contributed', () => {
    expect(AGENT_MODULES.map((module) => module.id)).not.toContain('memory');
  });

  it('leaves no route, nav entry, command or link', () => {
    expect(APP_FEATURES.workbench.map((placed) => placed.module.id)).not.toContain('memory');
    expect(APP_FEATURES.routes.map((route) => route.id)).not.toContain('memory');
    expect(APP_FEATURES.nav.map((entry) => entry.id)).not.toContain('memory');
    const commands = APP_FEATURES.commands.map((command) => command.id);
    expect(commands).not.toContain('memory.goTo');
    expect(commands).not.toContain('agents.memory');
    expect(manageMemoryPath()).toBeNull();
  });

  it('keeps the simple memory section in Settings', () => {
    expect(APP_FEATURES.settingsSections.map((section) => section.id)).toContain('agents-memory');
  });
});
