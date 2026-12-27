/** ApprovalProvider — hands an approval registry (./registry.ts) to every approval card below it. */
import type { ApprovalProviderProps } from '../types.ts';
import { ApprovalRegistryContext } from './registry.ts';

export function ApprovalProvider({ registry, children }: ApprovalProviderProps) {
  return <ApprovalRegistryContext value={registry}>{children}</ApprovalRegistryContext>;
}
