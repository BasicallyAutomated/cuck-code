/**
 * The project's rules (A2.27, A2.28, A2.26 "kept fresh"): its invariants (checked on every edit once accepted) and its
 * tripwires (a note put in front of the agent when work touches what it guards), each accepted or rejected here, and
 * the modules whose brief went stale since `/init` ran. Server projects only.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type {
  CodeInvariant,
  CodeKnowledge,
  CodeTripwire,
  DecideCodeKnowledgeRequest,
} from '../../../../api/contract/index.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy } from '../../../../copy/index.ts';
import { Badge, Button, Callout, Inline, Stack, StateView, Text } from '@cuckcode/ui';
import { useWorkspace } from '../../state/workspace.ts';
import { invariantRuleText, tripwireTriggerText } from './knowledge-model.ts';

function Decide({
  kind,
  item,
  busy,
  decide,
}: {
  readonly kind: 'invariant' | 'tripwire';
  readonly item: { readonly id: string; readonly status: 'proposed' | 'accepted' };
  readonly busy: boolean;
  readonly decide: (body: DecideCodeKnowledgeRequest) => void;
}) {
  const t = useCopy();
  return (
    <Inline gap="2">
      {item.status === 'proposed' ? (
        <Button
          size="sm"
          variant="primary"
          disabled={busy}
          onClick={() => {
            decide({ kind, id: item.id, decision: 'accept' });
          }}
        >
          {t('code.knowledge.rules.accept')}
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          decide({ kind, id: item.id, decision: 'reject' });
        }}
      >
        {t(item.status === 'proposed' ? 'code.knowledge.rules.reject' : 'code.knowledge.rules.remove')}
      </Button>
    </Inline>
  );
}

function Rule({
  children,
  title,
  status,
}: {
  readonly children: ReactNode;
  readonly title: string;
  readonly status: 'proposed' | 'accepted';
}) {
  const t = useCopy();
  return (
    <Stack gap="1">
      <Inline gap="2">
        <Text weight="semibold">{title}</Text>
        <Badge tone={status === 'accepted' ? 'success' : 'neutral'}>{t(`code.knowledge.rules.status.${status}`)}</Badge>
      </Inline>
      {children}
    </Stack>
  );
}

export function KnowledgeRules() {
  const t = useCopy();
  const { api } = useServices();
  const { project, keys } = useWorkspace();
  const client = useQueryClient();
  const key = [...keys.root, 'knowledge-rules'] as const;
  const query = useQuery({ queryKey: key, queryFn: ({ signal }) => api.getCodeKnowledge(project.id, { signal }) });
  const mutation = useMutation({
    mutationFn: (body: DecideCodeKnowledgeRequest) => api.decideCodeKnowledge(project.id, body),
    onSuccess: (answer: CodeKnowledge) => {
      client.setQueryData(key, answer);
    },
  });
  const decide = (body: DecideCodeKnowledgeRequest): void => {
    mutation.mutate(body);
  };
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
        void query.refetch();
      })}
      label={t('code.knowledge.rules.label')}
      isEmpty={(data: CodeKnowledge) =>
        data.invariants.length === 0 && data.tripwires.length === 0 && data.staleModules.length === 0
      }
      empty={{
        icon: 'rule',
        title: t('code.knowledge.rules.empty.title'),
        description: t('code.knowledge.rules.empty.description'),
      }}
      errorTitle={t('code.knowledge.errorTitle')}
    >
      {(data) => (
        <Stack gap="4">
          {data.staleModules.length === 0 ? null : (
            <Callout tone="warning" title={t('code.knowledge.rules.staleTitle')}>
              <Stack gap="1">
                {data.staleModules.map((stale) => (
                  <Text key={stale.module}>
                    {t('code.knowledge.rules.stale', {
                      module: stale.module,
                      changed: stale.changed,
                      total: stale.total,
                    })}
                  </Text>
                ))}
              </Stack>
            </Callout>
          )}
          {mutation.error === null ? null : <Text tone="danger">{toApiErrorBody(mutation.error).message}</Text>}
          <Text weight="semibold">{t('code.knowledge.rules.invariants')}</Text>
          {data.invariants.length === 0 ? <Text tone="muted">{t('code.knowledge.rules.noInvariants')}</Text> : null}
          {data.invariants.map((item: CodeInvariant) => (
            <Rule key={item.id} title={item.title} status={item.status}>
              <Text tone="muted" size="sm">
                {invariantRuleText(t, item.rule)}
              </Text>
              <Text size="sm">{item.why}</Text>
              <Decide kind="invariant" item={item} busy={mutation.isPending} decide={decide} />
            </Rule>
          ))}
          <Text weight="semibold">{t('code.knowledge.rules.tripwires')}</Text>
          {data.tripwires.length === 0 ? <Text tone="muted">{t('code.knowledge.rules.noTripwires')}</Text> : null}
          {data.tripwires.map((item: CodeTripwire) => (
            <Rule key={item.id} title={item.title} status={item.status}>
              <Text tone="muted" size="sm">
                {tripwireTriggerText(item.trigger)}
              </Text>
              {item.text === null ? null : (
                <Text size="sm" preserveLines>
                  {item.text}
                </Text>
              )}
              <Decide kind="tripwire" item={item} busy={mutation.isPending} decide={decide} />
            </Rule>
          ))}
        </Stack>
      )}
    </StateView>
  );
}
