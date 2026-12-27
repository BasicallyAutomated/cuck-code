/**
 * The Dependencies tab's drawing (A5.12), from the project's watch in its states (loading, error, the watch): the
 * switch and when it runs, "check now", and the offers as cards (./OfferCard.tsx). Pure: the data and the actions come
 * in as props (./DependencyWatchPanel.tsx connects them).
 */
import { useState } from 'react';
import { Button, Checkbox, Inline, ScrollArea, Stack, StateView, Text, TextField, type AsyncState } from '@cuckcode/ui';
import type { CodeDependencyWatch, SetCodeDependencyWatchRequest } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { OfferCard } from './OfferCard.tsx';

export interface DependencyWatchViewProps {
  readonly state: AsyncState<CodeDependencyWatch>;
  readonly onSet: (body: SetCodeDependencyWatchRequest) => void;
  readonly onCheck: () => void;
  readonly saving: boolean;
  readonly checking: boolean;
}

function Watch(props: Omit<DependencyWatchViewProps, 'state'> & { readonly watch: CodeDependencyWatch }) {
  const t = useCopy();
  const [cron, setCron] = useState(props.watch.cron ?? '0 6 * * *');
  const on = props.watch.scheduleId !== null;
  return (
    <Stack gap="3">
      <Checkbox
        id="dependency-watch-on"
        label={t('code.unattended.deps.on')}
        checked={on}
        onChange={(next) => {
          props.onSet({ on: next, cron });
        }}
      />
      <Inline gap="2">
        <TextField id="dependency-watch-cron" label={t('code.unattended.deps.cron')} value={cron} onChange={setCron} />
      </Inline>
      <Inline gap="2">
        <Button
          variant="secondary"
          disabled={!on || cron === props.watch.cron}
          loading={props.saving}
          onClick={() => {
            props.onSet({ on: true, cron });
          }}
        >
          {t('code.unattended.deps.save')}
        </Button>
        <Button icon="run" loading={props.checking} onClick={props.onCheck}>
          {t('code.unattended.deps.check')}
        </Button>
      </Inline>
      {props.watch.lastRunAt === null ? null : (
        <Text tone="muted">{`${t('code.unattended.deps.lastRun')} ${props.watch.lastRunAt.slice(0, 16).replace('T', ' ')}`}</Text>
      )}
      {props.watch.offers.length === 0 ? (
        <Text tone="muted">{t('code.unattended.deps.noOffers')}</Text>
      ) : (
        <Stack gap="2">
          {props.watch.offers.map((offer) => (
            <OfferCard key={offer.id} offer={offer} />
          ))}
        </Stack>
      )}
    </Stack>
  );
}

export function DependencyWatchView(props: DependencyWatchViewProps) {
  const t = useCopy();
  return (
    <ScrollArea label={t('code.unattended.deps.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('code.unattended.deps.intro')}</Text>
        <StateView
          state={props.state}
          label={t('code.unattended.deps.label')}
          isEmpty={() => false}
          empty={{
            icon: 'branch',
            title: t('code.unattended.deps.label'),
            description: t('code.unattended.deps.intro'),
          }}
          errorTitle={t('code.unattended.deps.errorTitle')}
        >
          {(watch) => (
            <Watch
              watch={watch}
              onSet={props.onSet}
              onCheck={props.onCheck}
              saving={props.saving}
              checking={props.checking}
            />
          )}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}
