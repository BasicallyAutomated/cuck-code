/**
 * What a trigger's outputs are as effects (A5.11), the shape a shadow report compares: each output's kind and what it
 * is aimed at, never anything that changes per firing (so what people did about an event can match it).
 */
import type { AutomationOutput, CodeShadowEffect } from '../../../src/api/contract/index.ts';
import type { TriggerRow } from '../triggers/repo.ts';

function target(trigger: TriggerRow, output: AutomationOutput): string {
  switch (output.kind) {
    case 'report':
      return trigger.name;
    case 'notification':
      return 'owner';
    case 'task':
      return output.title;
    case 'review_branch':
      return 'review';
    case 'webhook':
      return new URL(output.url).host;
  }
}

export const effectsOf = (trigger: TriggerRow, outputs: readonly AutomationOutput[]): readonly CodeShadowEffect[] =>
  outputs.map((output) => ({ kind: output.kind, target: target(trigger, output) }));
