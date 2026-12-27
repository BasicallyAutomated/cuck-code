/**
 * One choice a session put to its person (A2c.6): the question and the options side by side, each with a way to look
 * at it (a published page opens in its own window) and a Pick. A pick goes back to the session as its next message;
 * the card then shows what was picked. Someone who can see the project but is not the session's person reads it and
 * cannot pick (the server decides, and refuses). Four states through StateView; options stack on a phone.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { Badge, Button, Callout, Card, Heading, Inline, Stack, StateView, Text, useToast } from '@cuckcode/ui';
import type { ChoiceOption, ChoiceSet } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toApiErrorBody, toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { choiceKey, choiceQuery } from './choices-queries.ts';
import styles from './choices.module.css';

export function ChoicesView({ choiceId }: { readonly choiceId: string }) {
  const t = useCopy();
  const { api } = useServices();
  const choice = useQuery({
    ...choiceQuery(api, choiceId),
    // The session may be waiting: keep an open choice fresh (another tab or device may pick).
    refetchInterval: (query) => (query.state.data?.status === 'open' ? 5_000 : false),
  });
  const state = toAsyncState(choice, () => void choice.refetch());
  return (
    <StateView
      state={state}
      label={t('code.choices.region')}
      errorTitle={t('code.choices.errorTitle')}
      isEmpty={(data) => data.options.length === 0}
      empty={{
        icon: 'routeCode',
        title: t('code.choices.emptyTitle'),
        description: t('code.choices.emptyDescription'),
      }}
    >
      {(data) => <ChoiceBody choice={data} />}
    </StateView>
  );
}

function ChoiceBody({ choice }: { readonly choice: ChoiceSet }) {
  const t = useCopy();
  const { api } = useServices();
  const client = useQueryClient();
  const toast = useToast();
  const pick = useMutation({
    mutationFn: (optionId: string) => api.pickChoice(choice.id, { optionId }),
    onSuccess: (next) => {
      client.setQueryData(choiceKey(choice.id), next);
      toast.show({ tone: 'success', title: t('code.choices.sent') });
    },
    onError: (error: unknown) => {
      toast.show({ tone: 'danger', title: t('code.choices.pickFailed', { reason: toApiErrorBody(error).message }) });
      void client.invalidateQueries({ queryKey: choiceKey(choice.id) });
    },
  });
  const picked = choice.options.find((option) => option.id === choice.pickedOptionId);
  return (
    <Stack gap="4">
      <Heading level={2} size="lg">
        {choice.question}
      </Heading>
      {picked === undefined ? null : (
        <Callout tone="success" title={t('code.choices.pickedTitle', { title: picked.title })}>
          {t('code.choices.pickedDescription')}
        </Callout>
      )}
      {picked === undefined && !choice.canPick ? (
        <Callout tone="neutral" title={t('code.choices.viewOnlyTitle')}>
          {t('code.choices.viewOnly')}
        </Callout>
      ) : null}
      <ul className={styles['options']} aria-label={t('code.choices.optionsLabel')}>
        {choice.options.map((option) => (
          <li key={option.id} className={styles['option']}>
            <OptionCard
              option={option}
              picked={option.id === choice.pickedOptionId}
              canPick={choice.canPick}
              busy={pick.isPending && pick.variables === option.id}
              disabled={pick.isPending}
              onPick={() => {
                pick.mutate(option.id);
              }}
            />
          </li>
        ))}
      </ul>
    </Stack>
  );
}

function OptionCard(props: {
  readonly option: ChoiceOption;
  readonly picked: boolean;
  readonly canPick: boolean;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onPick: () => void;
}) {
  const t = useCopy();
  const { api, platform } = useServices();
  const toast = useToast();
  const headingId = useId();
  const { option } = props;
  const open = useMutation({
    mutationFn: async () => {
      if (option.pageId === null) return;
      const opened = await api.openBuild(option.pageId);
      await platform.openExternal(new URL(opened.url, document.baseURI).href);
    },
    onError: (error: unknown) => {
      toast.show({ tone: 'danger', title: t('code.choices.openFailed', { reason: toApiErrorBody(error).message }) });
    },
  });
  return (
    <Card aria-labelledby={headingId}>
      <Stack gap="3">
        <Inline gap="2" align="center" wrap>
          <Heading level={3} size="md" id={headingId}>
            {option.title}
          </Heading>
          {props.picked ? <Badge tone="success">{t('code.choices.pickedBadge')}</Badge> : null}
        </Inline>
        <div className={styles['grow']}>
          {option.description === null ? null : <Text tone="muted">{option.description}</Text>}
        </div>
        <Inline gap="2" wrap>
          {option.pageId === null ? null : (
            <Button
              variant="secondary"
              icon="externalLink"
              loading={open.isPending}
              onClick={() => {
                open.mutate();
              }}
            >
              {t('code.choices.openPage')}
            </Button>
          )}
          {props.canPick ? (
            <Button variant="primary" loading={props.busy} disabled={props.disabled} onClick={props.onPick}>
              {t('code.choices.pick')}
            </Button>
          ) : null}
        </Inline>
      </Stack>
    </Card>
  );
}
