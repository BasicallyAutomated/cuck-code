/**
 * The `steer` part in the Code tab (steering, 2026-11-29): its card for the AgentPartsProvider (`renderers`; the
 * kit draws nothing for this kind without it) and the phone timeline's step, both the person's words as
 * ./SteerMessage.tsx draws them. One that missed the reply's last step starts the next reply, whose own message it is:
 * nothing is drawn for it here.
 */
import { createElement, type ReactNode } from 'react';
import type { AgentPartRenderers } from '@cuckcode/ui';
import type { AgentPart } from '../../../../api/contract/index.ts';
import { SteerMessage } from './SteerMessage.tsx';

/** The `steer` part's card for the Code tab's AgentPartsProvider (`renderers`): the kit draws nothing without it. */
export function steerRenderers(): Pick<AgentPartRenderers, 'steer'> {
  return {
    steer: ({ part }) =>
      part.status === 'carried'
        ? null
        : createElement(SteerMessage, { text: part.text, status: part.status, sentAt: part.sentAt }),
  };
}

/** The phone timeline's step for a `steer` part (the person's words, as the desk draws them); other kinds: none. */
export function renderSteerStep(part: AgentPart): ReactNode | undefined {
  if (part.type !== 'steer') return undefined;
  return createElement(SteerMessage, { text: part.text, status: part.status, sentAt: part.sentAt });
}
