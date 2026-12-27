/**
 * Trust and safety with every switch off: no settings section, no blocks or mutes request (the chat's hooks stay
 * idle and every message shows as sent), and the queue section is gone from the admin console
 * (tests/unit/features/admin/capabilities-off.test.tsx).
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { useBlockedIds, useMutes } from '../../../src/app/moderation/queries.ts';
import { SHELL_SETTINGS_SECTIONS } from '../../../src/app/shell/settings-sections.ts';
import { createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    moderation: { report: false, blockMute: false, outputSafety: false },
  }),
);

const handles: ApiClientHandle[] = [];
afterEach(() => {
  cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

function Probe({ seen }: { readonly seen: (blocked: number, mutes: number) => void }) {
  const blocked = useBlockedIds();
  const mutes = useMutes();
  seen(blocked.size, mutes.length);
  return null;
}

describe('moderation switched off', () => {
  it('contributes no settings section', () => {
    const ids = SHELL_SETTINGS_SECTIONS.map((section) => section.id);
    expect(ids).not.toContain('moderation-blocked');
    expect(ids).not.toContain('moderation-reports');
  });

  it('never asks for blocks or mutes: nobody is blocked or muted', async () => {
    const apiHandle = createInProcessApiClient({
      scenario: { global: 'populated', endpoints: {} },
      seed: 1,
      deltaSink: () => undefined,
      latencyScale: 0,
    });
    handles.push(apiHandle);
    const api = apiHandle.client;
    const blocks = vi.spyOn(api, 'listBlockedPeople');
    const mutes = vi.spyOn(api, 'listMutes');
    const seen = vi.fn();
    render(
      <TestProviders services={createTestServices({ api, apiHandle })}>
        <Probe seen={seen} />
      </TestProviders>,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(blocks).not.toHaveBeenCalled();
    expect(mutes).not.toHaveBeenCalled();
    expect(seen).toHaveBeenLastCalledWith(0, 0);
  });
});
