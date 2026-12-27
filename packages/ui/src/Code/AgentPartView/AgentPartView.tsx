/**
 * AgentPartView — draws any agent part with its card from the registry (AGENT_PART_RENDERERS, ./registry.ts), or the
 * nearest AgentPartsProvider's override for that kind (props and when to use it: ../../types.ts). It hands the card
 * the provider's action sink, whether this part's action is being sent, and what that kind takes from the provider:
 * a file edit's diff opener, a command's live output, the session's mode for a permission prompt, the location
 * opener for a test run. A part kind with no renderer (a newer server) draws nothing.
 */
import type { AgentPartCardProps, AgentPartsProviderProps, AgentPartViewProps } from '../../types.ts';
import { memo } from 'react';
import { AgentPartsContext, useAgentParts, useAgentPartBusy, useCommandOutput } from './context.ts';
import { AGENT_PART_RENDERERS } from './registry.ts';

/** What every card gets from the provider, whatever its kind. */
type CommonProps = Omit<AgentPartCardProps<never>, 'part'>;

/** Supplies AgentPartView's context to a timeline (the Code tab wraps its coding chat in one). */
export function AgentPartsProvider({ value, children }: AgentPartsProviderProps) {
  return <AgentPartsContext value={value}>{children}</AgentPartsContext>;
}

/** Memoized on the part: a card re-renders when its part, its busy mark or its output changes, or the provider's value. */
export const AgentPartView = memo(function AgentPartView({ part }: AgentPartViewProps) {
  const context = useAgentParts();
  const busy = useAgentPartBusy(part.id);
  const streamed = useCommandOutput(part.type === 'command' ? part.streamId : null);
  const common: CommonProps = {
    ...(context.onAction === undefined ? {} : { onAction: context.onAction }),
    busy,
  };
  const renderers = { ...AGENT_PART_RENDERERS, ...context.renderers };
  switch (part.type) {
    case 'plan': {
      const Card = renderers.plan;
      return <Card part={part} {...common} />;
    }
    case 'file_edit': {
      const Card = renderers.file_edit;
      const { onOpenDiff } = context;
      return (
        <Card
          part={part}
          {...common}
          {...(onOpenDiff === undefined
            ? {}
            : {
                onOpenDiff: () => {
                  onOpenDiff(part);
                },
              })}
        />
      );
    }
    case 'command': {
      const Card = renderers.command;
      const output = streamed;
      return <Card part={part} {...common} {...(output === undefined ? {} : { output })} />;
    }
    case 'permission_request': {
      const Card = renderers.permission_request;
      return <Card part={part} {...common} {...(context.mode === undefined ? {} : { mode: context.mode })} />;
    }
    case 'test_run': {
      const Card = renderers.test_run;
      const { onOpenLocation } = context;
      return <Card part={part} {...common} {...(onOpenLocation === undefined ? {} : { onOpenLocation })} />;
    }
    case 'checkpoint': {
      const Card = renderers.checkpoint;
      return <Card part={part} {...common} />;
    }
    // The runtime's newer kinds: drawn by a provider's card for that kind, else nothing (their cards come with the
    // lanes that emit them).
    case 'subagent_started': {
      const Card = renderers.subagent_started;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    case 'subagent_result': {
      const Card = renderers.subagent_result;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    case 'question': {
      const Card = renderers.question;
      return <Card part={part} {...common} />;
    }
    case 'known_unknowns': {
      const Card = renderers.known_unknowns;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    case 'plan_step': {
      const Card = renderers.plan_step;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    case 'review_hunk': {
      const Card = renderers.review_hunk;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    // A command handed back to the person to run (its Run is the one-time approval of exactly that command).
    case 'hand_back': {
      const Card = renderers.hand_back;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    case 'choice_pick': {
      const Card = renderers.choice_pick;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    case 'model_route': {
      const Card = renderers.model_route;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    // Hub API 2.3: the host draws these (they act through its own endpoints).
    case 'hub_approval': {
      const Card = renderers.hub_approval;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    case 'hub_publish': {
      const Card = renderers.hub_publish;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    // A message the person sent while the reply ran (steering): the host draws it as their words.
    case 'steer': {
      const Card = renderers.steer;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    // A message another of the person's chats sent this one: the host draws it as another agent's words (data).
    case 'peer_message': {
      const Card = renderers.peer_message;
      return Card === undefined ? null : <Card part={part} {...common} />;
    }
    default:
      return null;
  }
});
