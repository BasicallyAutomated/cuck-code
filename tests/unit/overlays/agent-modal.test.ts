/**
 * useAgentModal's guard (capability `overlays.agentRequiredModals`): off (the default), an agent's `required` modal
 * is refused with a ModalPolicyError (the agent goes through an approval or a Popout); on, it is shown like any.
 * Both pinned with withSwitches, so the test holds whatever config/capabilities.ts ships.
 */
import { describe, expect, it, vi } from 'vitest';
import { t } from '../../../src/copy/index.ts';
import type { ModalApi, ModalConfig } from '@cuckcode/ui';

const alertTitle = t('gallery.overlayPlayground.presets.alertTitle');
const alertDescription = t('gallery.overlayPlayground.presets.alertDescription');

const required: ModalConfig<boolean> = {
  title: alertTitle,
  actions: [],
  dismiss: 'required',
  dismissValue: false,
};

function fakeApi(): ModalApi & { readonly calls: unknown[][] } {
  const calls: unknown[][] = [];
  const open = (...args: unknown[]): Promise<unknown> => {
    calls.push(args);
    return Promise.resolve(true);
  };
  return { open, calls };
}

describe('agent modal guard (switch off)', () => {
  it('passes origin agent and refuses nothing itself: the library refuses required modals', async () => {
    vi.resetModules();
    vi.doMock('../../../config/capabilities.ts', async (importOriginal) =>
      (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
        overlays: { agentRequiredModals: false },
      }),
    );
    const { agentModal, isModalPolicyError } = await import('../../../src/app/overlays/agent-modal.ts');
    const { modal } = await import('@cuckcode/ui');
    const api = fakeApi();
    await agentModal(api).open(required);
    expect(api.calls[0]?.[1]).toEqual({ origin: 'agent', allowAgentRequired: false });
    // The real library refuses it.
    const refused = await agentModal(modal)
      .open(required)
      .catch((error: unknown) => error);
    expect(isModalPolicyError(refused)).toBe(true);
    vi.doUnmock('../../../config/capabilities.ts');
  });
});

describe('agent modal guard (switch on)', () => {
  it('lets the app’s policy allow agents’ required modals', async () => {
    vi.resetModules();
    vi.doMock('../../../config/capabilities.ts', async (importOriginal) =>
      (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
        overlays: { agentRequiredModals: true },
      }),
    );
    const { agentModal } = await import('../../../src/app/overlays/agent-modal.ts');
    const api = fakeApi();
    await agentModal(api).open('critical-alert', { title: alertTitle, description: alertDescription });
    expect(api.calls[0]).toEqual([
      'critical-alert',
      { title: alertTitle, description: alertDescription },
      { origin: 'agent', allowAgentRequired: true },
    ]);
    vi.doUnmock('../../../config/capabilities.ts');
  });
});
