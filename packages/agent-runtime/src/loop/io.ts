import type { PermissionDecision } from '@cuckcode/tool-host/protocol';
import type { ActionRequest, RuntimeEvent } from '../types.ts';

/** Who watches a turn and answers for the person. */
export interface TurnIo {
  emit(event: RuntimeEvent): void;
  /** The person's answer to an action the gate could not decide alone (`escalation`: the reviewer's reason). */
  askPerson(request: ActionRequest, escalation: string | null, signal: AbortSignal): Promise<PermissionDecision>;
}
