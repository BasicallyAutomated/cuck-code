/**
 * `useModal()` / `modal.open(preset | config)`: shows an imperative modal (when its turn in the blocking queue comes)
 * and resolves with the user's answer, typed by the preset (`ModalPresetMap`) or the config.
 *
 * Agents: a request from an AI or agent (`origin: 'agent'`) may never be `required` unless the app's policy allows
 * it (`allowAgentRequired`, from the capability `overlays.agentRequiredModals`, src/app/overlays). It is refused with
 * a ModalPolicyError instead, and the agent goes through approvals or a Popout.
 *
 * Preset names (`open('terms', params)`) load ./presets.ts on first use; `confirm` is built in ./store.ts.
 */
import type { ConfirmOptions, ModalApi, ModalConfig, ModalOpenOptions, ModalPresetMap } from '../types.ts';
import { resolveModalDismiss } from '../Overlay/dismiss.ts';
import { registerModalHost } from './asked.ts';
import { ModalHost } from './ModalHost.tsx';
import { confirmConfig, openModalConfig } from './store.ts';

/** Refused by the modal policy (an agent asked for a `required` modal). */
export class ModalPolicyError extends Error {
  override readonly name = 'ModalPolicyError';
  constructor() {
    super('An agent may not open a required modal; use an approval or a Popout.');
  }
}

/** Whether a config is `required` (no way out but an action). */
const isRequired = (config: ModalConfig<unknown>): boolean => {
  const policy = resolveModalDismiss(config.dismiss ?? 'explicit');
  return !policy.escape && !policy.backdrop && !policy.closeButton;
};

function guarded<R>(config: ModalConfig<R>, options: ModalOpenOptions = {}): Promise<R> {
  if (options.origin === 'agent' && options.allowAgentRequired !== true && isRequired(config as ModalConfig<unknown>)) {
    return Promise.reject(new ModalPolicyError());
  }
  // The asker brings the host that draws it (ModalHostGate renders it from the first request).
  registerModalHost(ModalHost);
  return openModalConfig(config);
}

const loadPresets = () => import('./presets.ts');

function open(
  target: keyof ModalPresetMap | ModalConfig<unknown>,
  paramsOrOptions?: unknown,
  maybeOptions?: ModalOpenOptions,
): Promise<unknown> {
  if (typeof target !== 'string') return guarded(target, paramsOrOptions as ModalOpenOptions | undefined);
  if (target === 'confirm') return guarded(confirmConfig(paramsOrOptions as ConfirmOptions), maybeOptions);
  return loadPresets().then(({ buildModalPreset }) => guarded(buildModalPreset(target, paramsOrOptions), maybeOptions));
}

/** `modal.open(preset, params)` or `modal.open(config)`: a typed promise of the answer. Usable outside React. */
export const modal: ModalApi = { open };

/** Stable identity: safe in effect and callback dependency lists. */
export function useModal(): ModalApi {
  return modal;
}
