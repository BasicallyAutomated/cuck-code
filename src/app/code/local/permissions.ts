/**
 * Local permission requests in the agent-part vocabulary. In local mode the desktop app's tool host asks the user
 * itself (a `permission` event from `Platform.localTools`), not the server: the request becomes a pending
 * `permission_request` part, so the same card renders it (the library's part renderers), and the card's
 * `{ kind: 'permission' }` action is answered on the local session instead of `actOnCodePart`.
 */
import type { PermissionRequestPart } from '../../../api/contract/index.ts';
import type { PermissionDecision, PermissionRequest } from '../../../../packages/tool-host/src/protocol/index.ts';

/** A local request as a pending `permission_request` part (its id is the request id). */
export function toPermissionPart(request: PermissionRequest): PermissionRequestPart {
  return {
    type: 'permission_request',
    id: request.requestId,
    action: request.category,
    tool: request.tool,
    target: request.target,
    cwd: request.cwd ?? null,
    sessionRule: request.sessionRule,
    options: request.options,
    status: 'pending',
    decision: null,
  };
}

/** The part once the user answered. */
export function answeredPart(part: PermissionRequestPart, decision: PermissionDecision): PermissionRequestPart {
  return { ...part, status: decision === 'deny' ? 'denied' : 'allowed', decision };
}
