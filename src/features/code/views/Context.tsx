/**
 * The visible starting context (A2.31, § Beating OpenCode › A visible starting context): what the session's next turn
 * starts with — instructions, the brief, memories, the model family's preamble, a summary of earlier turns, the
 * tools — and how many tokens each takes, from `getCodeSessionContext` (the server builds it with the same function
 * as the system prompt it sends), and the text of an item sent whole (the working policy, A4g.14). Read when the
 * disclosure first opens, and again after each turn. Server sessions
 * only: a local session's context is built on this machine and not served.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { CodeStartingContext } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { DescriptionList, Disclosure, ScrollArea, Stack, StateView, Text } from '@cuckcode/ui';
import styles from '../code.module.css';

function ContextList({ sessionId, turns }: { readonly sessionId: string; readonly turns: number }) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery({
    queryKey: ['code', 'session-context', sessionId, turns],
    queryFn: ({ signal }) => api.getCodeSessionContext(sessionId, { signal }),
  });
  const { refetch } = query;
  const retry = useCallback(() => {
    void refetch();
  }, [refetch]);
  return (
    <StateView
      state={toAsyncState({ status: query.status, data: query.data, error: query.error }, retry)}
      label={t('code.agent.context.label')}
      isEmpty={(data: CodeStartingContext) => data.items.length === 0}
      empty={{ icon: 'info', title: t('code.agent.context.empty') }}
      errorTitle={t('code.agent.context.errorTitle')}
    >
      {(data) => (
        <Stack gap="2">
          <Text size="sm" tone="muted">
            {t('code.agent.context.total', { tokens: data.totalTokens, family: data.family })}
          </Text>
          <DescriptionList
            layout="columns"
            label={t('code.agent.context.label')}
            items={data.items.map((item, index) => ({
              id: `${item.kind}-${String(index)}`,
              term: item.label,
              details:
                item.truncated === true
                  ? t('code.agent.context.itemCut', { tokens: item.tokens })
                  : t('code.agent.context.item', { tokens: item.tokens }),
            }))}
          />
          {/* An item sent with its text (the working policy, A4g.14): shown as the model gets it. */}
          {data.items.flatMap((item, index) =>
            item.text === undefined
              ? []
              : [
                  <Stack key={`text-${String(index)}`} gap="1">
                    <Text size="sm" weight="semibold">
                      {item.label}
                    </Text>
                    {/* Its own scroller, so a long text never pushes the transcript out of the column. */}
                    <div className={styles['context-text']}>
                      <ScrollArea label={t('code.agent.context.text', { label: item.label })} focusable>
                        <Text size="sm" tone="muted" preserveLines>
                          {item.text}
                        </Text>
                      </ScrollArea>
                    </div>
                  </Stack>,
                ],
          )}
        </Stack>
      )}
    </StateView>
  );
}

/** A closed disclosure above the composer; its list is read the first time it opens. */
export function StartingContext({ sessionId, turns }: { readonly sessionId: string; readonly turns: number }) {
  const t = useCopy();
  return (
    <Disclosure showLabel={t('code.agent.context.show')} hideLabel={t('code.agent.context.hide')} lazy>
      <ContextList sessionId={sessionId} turns={turns} />
    </Disclosure>
  );
}
