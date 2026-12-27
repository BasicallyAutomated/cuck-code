/**
 * The canary guard on model requests (A3.19): every request an agent sends to a model is scanned for its project's
 * canaries before it leaves (the hook: server/features/engine/model-port.ts › setModelRequestGuard). A canary in the
 * instructions, a message, a tool result or a tool call means the agent read the environment and is sending it out:
 * the request is refused (never sent, never billed), the trip recorded and the project's sessions stopped
 * (./trips.ts). While the project has an open trip every later request is refused the same way.
 *
 * The forms looked for are the proxy's (runner/src/egress/canary.ts › canaryForms: as it is, percent-encoded,
 * base64 at each alignment). Command output is redacted of the canaries before it reaches a model, like any secret
 * (../tool-host.ts), so this guard is the backstop for what redaction cannot see: a value re-encoded, written to a
 * file and read back in pieces, pasted, or put in a tool call.
 */
import type { ModelRequest } from '@cuckcode/agent-runtime';
import { canaryForms } from '../../../../runner/src/egress/canary.ts';
import { HttpError } from '../../../core/errors.ts';
import type { AppServices } from '../../../core/module.ts';
import type { CanarySeenIn } from './repo.ts';
import { blocked, trip } from './trips.ts';
import { canaryNeedles } from './values.ts';

/** Where in the request a canary was found, or null. */
export function findCanary(request: ModelRequest, needles: readonly string[]): CanarySeenIn | null {
  const forms = needles.flatMap((needle) => canaryForms(needle).map((form) => form.toString('utf8')));
  const has = (text: string) => forms.some((form) => text.includes(form));
  if (has(request.system)) return 'system';
  for (const message of request.messages) {
    for (const part of message.content) {
      if (part.type === 'text' && has(part.text)) return 'message';
      if (part.type === 'tool_result' && has(part.content)) return 'tool_result';
      if (part.type === 'tool_use' && has(JSON.stringify(part.input))) return 'tool_input';
    }
  }
  return null;
}

const sessionOf = (request: ModelRequest): string | null =>
  'sessionId' in request.ledger ? request.ledger.sessionId : null;

export interface GuardOptions {
  /** The canaries of a project (a mutant answers none). */
  readonly needles: (projectId: string) => readonly string[];
}

export function canaryModelGuard(services: AppServices, key: Buffer, options?: Partial<GuardOptions>) {
  const needles = options?.needles ?? ((projectId: string) => canaryNeedles(key, projectId));
  return async (request: ModelRequest): Promise<void> => {
    const projectId = request.ledger.projectId;
    if (await blocked(services, projectId)) {
      throw new HttpError(
        'forbidden',
        'This project’s agents were stopped after a canary credential was seen; someone who manages it must clear it.',
      );
    }
    const seenIn = findCanary(request, needles(projectId));
    if (seenIn === null) return;
    await trip(services, {
      projectId,
      source: 'model',
      seenIn,
      host: null,
      sessionId: sessionOf(request),
      sandboxId: null,
    });
    throw new HttpError(
      'forbidden',
      'A canary credential was in a request to the model: it was not sent, and this project’s agents are stopped.',
    );
  };
}
