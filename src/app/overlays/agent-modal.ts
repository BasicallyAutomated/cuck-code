/**
 * useAgentModal — the ONE way an AI or agent asks for a modal (Wave 6U's tools call it; nothing agent-driven calls
 * `useModal()` directly). The rule (docs/design-bible/10-patterns.md › Overlays): an agent never opens a `required`
 * (blocking) modal on its own. It asks through an approval (6Q) or shows a non-intrusive Popout (`ai-result`)
 * instead. `open()` passes `origin: 'agent'`, so the library refuses a required config with a ModalPolicyError,
 * unless the app's policy (capability `overlays.agentRequiredModals`, default off) allows it.
 *
 *   const agentModal = useAgentModal();
 *   try { await agentModal.open(config); } catch (error) { if (isModalPolicyError(error)) requestApproval(…); }
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { ModalPolicyError, useModal, type ModalApi, type ModalConfig, type ModalPresetMap } from '@cuckcode/ui';

export interface AgentModal {
  open<P extends keyof ModalPresetMap>(
    preset: P,
    params: ModalPresetMap[P]['params'],
  ): Promise<ModalPresetMap[P]['result']>;
  open<R>(config: ModalConfig<R>): Promise<R>;
}

/** Whether a rejection is the policy refusing an agent's required modal (route it to an approval instead). */
export const isModalPolicyError = (error: unknown): error is ModalPolicyError => error instanceof ModalPolicyError;

/** The guard (exported for tests): `allowRequired` defaults to the capability. */
export function agentModal(
  api: ModalApi,
  allowRequired: boolean = CAPABILITIES.overlays.agentRequiredModals,
): AgentModal {
  const options = { origin: 'agent' as const, allowAgentRequired: allowRequired };
  const open = (target: keyof ModalPresetMap | ModalConfig<unknown>, params?: unknown): Promise<unknown> =>
    typeof target === 'string' ? api.open(target, params as never, options) : api.open(target, options);
  return { open };
}

export function useAgentModal(): AgentModal {
  return agentModal(useModal());
}
