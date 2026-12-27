/**
 * The Automations panel's drawing (A2b.1, A2b.5, A2b.6), from the project's automations in their four states (loading,
 * error, empty, the lists): what is waiting or running (a waiting run says why, and until when when it clears by
 * itself), the triggers (a monitor with its health), and what they made (outputs, outgoing webhooks with their
 * attempts). Pure: the data and the actions come in as props (./AutomationsPanel.tsx connects them).
 */
import {
  Badge,
  Button,
  Inline,
  ListRow,
  RowList,
  ScrollArea,
  SettingsSection,
  Stack,
  StateView,
  Text,
  type AsyncState,
  type Tone,
} from '@cuckcode/ui';
import type { CodeAutomations, CodeTrigger, QueuedRun } from '../../../../api/contract/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import {
  attemptsText,
  healthOf,
  monitorRule,
  outputsText,
  parkedText,
  parkedUntil,
  sourceText,
  workText,
} from './words.ts';

const RUN_TONE: Record<QueuedRun['state'], Tone> = {
  queued: 'neutral',
  running: 'accent',
  parked: 'warning',
  resumed: 'accent',
  failed: 'danger',
  done: 'success',
};
const HEALTH_TONE = { healthy: 'success', failing: 'danger', unknown: 'neutral' } as const satisfies Record<
  string,
  Tone
>;
const DELIVERY_TONE = { pending: 'warning', delivered: 'success', failed: 'danger' } as const satisfies Record<
  string,
  Tone
>;

export interface AutomationsViewProps {
  readonly state: AsyncState<CodeAutomations>;
  readonly onCreate: () => void;
  readonly onResume: (run: QueuedRun) => void;
  readonly onDelete: (trigger: CodeTrigger) => void;
  /** The run or trigger whose action is in flight. */
  readonly busyId: string | null;
}

const isEmpty = (data: CodeAutomations): boolean =>
  data.triggers.length === 0 && data.runs.length === 0 && data.outputs.length === 0 && data.deliveries.length === 0;

function Runs(props: Pick<AutomationsViewProps, 'onResume' | 'busyId'> & { readonly runs: readonly QueuedRun[] }) {
  const t = useCopy();
  return (
    <SettingsSection id="code-automations-runs" title={t('code.automations.runsTitle')}>
      <RowList label={t('code.automations.runsTitle')} isEmpty={props.runs.length === 0}>
        {props.runs.map((run) => {
          const until = parkedUntil(run.parked);
          return (
            <ListRow
              key={run.id}
              title={workText(t, run)}
              status={{ tone: RUN_TONE[run.state], label: t(`code.automations.state.${run.state}`) }}
              {...(run.parked === null ? {} : { description: parkedText(t, run.parked) })}
              meta={[
                { id: 'queued', label: '', time: run.enqueuedAt },
                ...(until === null ? [] : [{ id: 'until', label: t('code.automations.until'), time: until }]),
              ]}
              {...(run.state === 'parked'
                ? {
                    trailing: (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={props.busyId === run.id}
                        onClick={() => {
                          props.onResume(run);
                        }}
                      >
                        {run.parked?.kind === 'budget'
                          ? t('code.automations.resumeUncapped')
                          : t('code.automations.resume')}
                      </Button>
                    ),
                  }
                : {})}
            />
          );
        })}
      </RowList>
      {props.runs.length === 0 ? <Text tone="muted">{t('code.automations.noRuns')}</Text> : null}
    </SettingsSection>
  );
}

function Triggers(
  props: Pick<AutomationsViewProps, 'onDelete' | 'busyId'> & { readonly triggers: readonly CodeTrigger[] },
) {
  const t = useCopy();
  return (
    <SettingsSection id="code-automations-triggers" title={t('code.automations.triggersTitle')}>
      <RowList label={t('code.automations.triggersTitle')} isEmpty={props.triggers.length === 0}>
        {props.triggers.map((trigger) => {
          const rule = monitorRule(t, trigger.source);
          const health = healthOf(trigger);
          const makes = [
            ...(trigger.action.prompt === null ? [] : [t('code.automations.startsSession')]),
            ...(trigger.action.outputs.length === 0
              ? []
              : [t('code.automations.makes', { outputs: outputsText(t, trigger.action.outputs) })]),
          ];
          return (
            <ListRow
              key={trigger.id}
              title={trigger.name}
              description={[sourceText(t, trigger.source), rule, ...makes].filter((part) => part !== null).join(' · ')}
              {...(trigger.source.kind === 'monitor'
                ? { status: { tone: HEALTH_TONE[health], label: t(`code.automations.health.${health}`) } }
                : {})}
              meta={[
                trigger.lastFiredAt === null
                  ? { id: 'fired', label: t('code.automations.never') }
                  : { id: 'fired', label: t('code.automations.lastFired'), time: trigger.lastFiredAt },
              ]}
              trailing={
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  loading={props.busyId === trigger.id}
                  onClick={() => {
                    props.onDelete(trigger);
                  }}
                >
                  {t('code.automations.delete', { name: trigger.name })}
                </Button>
              }
            />
          );
        })}
      </RowList>
      {props.triggers.length === 0 ? <Text tone="muted">{t('code.automations.noTriggers')}</Text> : null}
    </SettingsSection>
  );
}

function Made({ data }: { readonly data: CodeAutomations }) {
  const t = useCopy();
  const nothing = data.outputs.length === 0 && data.deliveries.length === 0;
  return (
    <SettingsSection id="code-automations-made" title={t('code.automations.madeTitle')}>
      <RowList label={t('code.automations.madeTitle')} isEmpty={nothing}>
        {data.outputs.map((output) => (
          <ListRow
            key={output.id}
            title={output.ref ?? output.title}
            titleMono={output.ref !== null}
            description={output.body}
            leading={<Badge>{t(`code.automations.outputs.${output.kind}`)}</Badge>}
            meta={[{ id: 'made', label: '', time: output.createdAt }]}
          />
        ))}
        {data.deliveries.map((delivery) => (
          <ListRow
            key={delivery.id}
            title={delivery.host}
            titleMono
            leading={<Badge>{t('code.automations.outputs.webhook')}</Badge>}
            status={{ tone: DELIVERY_TONE[delivery.state], label: t(`code.automations.delivery.${delivery.state}`) }}
            meta={[
              { id: 'attempts', label: attemptsText(t, delivery.attempts) },
              ...(delivery.nextAttemptAt === null || delivery.state !== 'pending'
                ? []
                : [{ id: 'next', label: t('code.automations.nextAttempt'), time: delivery.nextAttemptAt }]),
            ]}
          />
        ))}
      </RowList>
      {nothing ? <Text tone="muted">{t('code.automations.noOutputs')}</Text> : null}
    </SettingsSection>
  );
}

export function AutomationsView(props: AutomationsViewProps) {
  const t = useCopy();
  return (
    <ScrollArea label={t('code.automations.label')} focusable>
      <Stack gap="4">
        <Text tone="muted">{t('code.automations.intro')}</Text>
        <Inline gap="2">
          <Button icon="plus" onClick={props.onCreate}>
            {t('code.automations.create.button')}
          </Button>
        </Inline>
        <StateView
          state={props.state}
          label={t('code.automations.regionLabel')}
          isEmpty={isEmpty}
          empty={{
            icon: 'clock',
            title: t('code.automations.empty.title'),
            description: t('code.automations.empty.description'),
          }}
          errorTitle={t('code.automations.errorTitle')}
        >
          {(data) => (
            <Stack gap="4">
              <Runs runs={data.runs} onResume={props.onResume} busyId={props.busyId} />
              <Triggers triggers={data.triggers} onDelete={props.onDelete} busyId={props.busyId} />
              <Made data={data} />
            </Stack>
          )}
        </StateView>
      </Stack>
    </ScrollArea>
  );
}
