/**
 * The check budget (A2b.16; DESIGN § Harness ideas, § The supervisor, § Choosing the model): the project's preset,
 * every extra AI check as a switch with what it measurably costs here, and the checks suggested off. A suggestion
 * changes nothing until the person accepts it. Draws from data only (./CheckBudgetView.tsx loads it); its states are
 * loading, error, empty (nothing measured yet) and populated. In the compact layout each check's row stacks.
 */
import { Button, Callout, Heading, SegmentedControl, Select, Text } from '@cuckcode/ui';
import type {
  CheckBudgetView,
  CheckKind,
  CheckKindSpendView,
  CheckPreset,
  CheckSwitch,
} from '../../../../api/contract/index.ts';
import { formatCount, formatList } from '../../../../app/shell/index.ts';
import { useCopy } from '../../../../copy/index.ts';
import { formatCheckCost, spendLine } from './check-budget-model.ts';
import styles from './CheckBudget.module.css';

export interface CheckBudgetProps {
  readonly view: CheckBudgetView;
  /** The check whose suggestion is being decided now, if any. */
  readonly deciding: CheckKind | null;
  readonly saving: boolean;
  readonly onPreset: (preset: CheckPreset) => void;
  readonly onSwitch: (kind: CheckKind, value: CheckSwitch) => void;
  readonly onDecide: (kind: CheckKind, decision: 'accept' | 'dismiss') => void;
}

const PRESETS: readonly CheckPreset[] = ['full', 'balanced', 'conservative'];
const SWITCHES: readonly CheckSwitch[] = ['on', 'auto', 'off'];

function SpendText({ spend }: { readonly spend: CheckKindSpendView }) {
  const t = useCopy();
  const line = spendLine(spend);
  const text =
    line.kind === 'notMeasured'
      ? t('checkBudget.spend.notMeasured')
      : line.kind === 'unpriced'
        ? t('checkBudget.spend.unpriced', { names: formatList(line.names) })
        : t('checkBudget.spend.cost', {
            cost: line.floor
              ? t('checkBudget.spend.floor', { cost: formatCheckCost(line.cost) })
              : formatCheckCost(line.cost),
            calls: formatCount(line.calls),
          });
  return (
    <Text size="sm" tone={line.kind === 'cost' ? 'default' : 'muted'}>
      <span data-ui="check-spend" data-state={line.kind}>
        {text}
      </span>
      {line.kind === 'cost' && line.floor ? (
        <span>{` · ${t('checkBudget.spend.unpriced', { names: formatList(spend.unpriced) })}`}</span>
      ) : null}
    </Text>
  );
}

export function CheckBudget(props: CheckBudgetProps) {
  const t = useCopy();
  const { view } = props;
  const kindName = (kind: CheckKind) => t(`checkBudget.kind.${kind}`);
  return (
    <section className={styles['budget']} aria-label={t('checkBudget.title')} data-ui="check-budget">
      <div className={styles['head']}>
        {view.canChange ? (
          <SegmentedControl
            label={t('checkBudget.preset.label')}
            value={view.preset}
            options={PRESETS.map((preset) => ({ value: preset, label: t(`checkBudget.preset.${preset}`) }))}
            onChange={props.onPreset}
          />
        ) : (
          <Text weight="semibold">{t(`checkBudget.preset.${view.preset}`)}</Text>
        )}
        <Text size="sm" tone="muted">
          {t(`checkBudget.preset.from.${view.presetFrom}`)}
          {' · '}
          {t('checkBudget.preset.help')}
        </Text>
        {view.canChange ? null : (
          <Text size="sm" tone="muted">
            {t('checkBudget.readOnly')}
          </Text>
        )}
      </div>
      {view.suggestions.length === 0 ? null : (
        <section className={styles['section']} aria-label={t('checkBudget.suggestions.title')}>
          <Heading level={3} size="md">
            {t('checkBudget.suggestions.title')}
          </Heading>
          {view.suggestions.map((suggestion) => (
            <div key={suggestion.kind} data-ui="check-suggestion" data-kind={suggestion.kind}>
              <Callout tone="accent" icon="budget">
                <Text>
                  {t('checkBudget.suggestions.body', {
                    kind: kindName(suggestion.kind),
                    runs: formatCount(suggestion.runs),
                  })}{' '}
                  {t('checkBudget.suggestions.note')}
                </Text>
                {view.canChange ? (
                  <div className={styles['actions']}>
                    <Button
                      size="sm"
                      variant="secondary"
                      loading={props.deciding === suggestion.kind}
                      onClick={() => {
                        props.onDecide(suggestion.kind, 'accept');
                      }}
                    >
                      {t('checkBudget.suggestions.accept')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={props.deciding === suggestion.kind}
                      onClick={() => {
                        props.onDecide(suggestion.kind, 'dismiss');
                      }}
                    >
                      {t('checkBudget.suggestions.dismiss')}
                    </Button>
                  </div>
                ) : null}
              </Callout>
            </div>
          ))}
        </section>
      )}
      <section className={styles['section']} aria-label={t('checkBudget.spend.title')}>
        <Heading level={3} size="md">
          {t('checkBudget.spend.title')}
        </Heading>
        <Text size="sm" tone="muted">
          {t('checkBudget.spend.window', { days: formatCount(view.windowDays) })}
        </Text>
        <ul className={styles['list']}>
          {view.switches.map((entry) => {
            const spend = view.spend.find((candidate) => candidate.kind === entry.kind);
            return (
              <li key={entry.kind} className={styles['row']} data-ui="check-row" data-kind={entry.kind}>
                <div className={styles['name']}>
                  <Text weight="semibold">{kindName(entry.kind)}</Text>
                  <Text size="sm" tone="muted">
                    {t(`checkBudget.preset.from.${entry.from}`)}
                  </Text>
                </div>
                <div className={styles['cost']}>
                  {spend === undefined ? null : <SpendText spend={spend} />}
                  {spend === undefined || spend.runs === 0 ? null : (
                    <Text size="sm" tone="muted">
                      {t('checkBudget.spend.runs', {
                        runs: formatCount(spend.runs),
                        caught: formatCount(spend.caught),
                      })}
                    </Text>
                  )}
                </div>
                <Select
                  label={t('checkBudget.switch.label', { kind: kindName(entry.kind) })}
                  hideLabel
                  disabled={!view.canChange || props.saving}
                  value={entry.value}
                  options={SWITCHES.map((value) => ({ value, label: t(`checkBudget.switch.${value}`) }))}
                  onChange={(value) => {
                    props.onSwitch(entry.kind, value);
                  }}
                />
              </li>
            );
          })}
        </ul>
      </section>
    </section>
  );
}
