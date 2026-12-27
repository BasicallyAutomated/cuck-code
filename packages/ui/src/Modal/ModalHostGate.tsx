/**
 * ModalHostGate — what UiProvider mounts for the imperative modals: nothing until the first `useModal().open` or
 * `useConfirm()` request, then ModalHost, which registered itself when the code that asks loaded (./asked.ts). So the
 * host and the request store never weigh on the entry, and the first dialog shows at once.
 */
import { createElement } from 'react';
import { useModalHost } from './asked.ts';

export function ModalHostGate() {
  const Host = useModalHost();
  // The registered component is one module-level constant (never made during render).
  return Host === null ? null : createElement(Host);
}
