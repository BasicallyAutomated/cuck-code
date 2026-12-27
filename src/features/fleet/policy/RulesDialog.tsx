/**
 * The change rules (A3.15): which tag carries which rule. One rule per row: a tag, and either "every action asks" or
 * "only in a window" of days and hours in one zone. Previewed first like a machine's policy; Apply waits for a preview
 * of exactly this list.
 */
import { Button, CheckboxGroup, Dialog, Inline, Select, Stack, TextField } from '@cuckcode/ui';
import { useState } from 'react';
import type { FleetChangeRule, FleetPolicyDryRun } from '../../../api/contract/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import { minutesOf, WEEKDAYS, hhmm, type Weekday } from '../board/schedule-form.ts';
import { DryRunView } from './DryRunView.tsx';
import { usePolicyChange } from './use-policy.ts';

interface Draft {
  readonly id: string;
  readonly tag: string;
  readonly requires: 'ask' | 'window';
  readonly zone: string;
  readonly days: readonly Weekday[];
  readonly from: string;
  readonly to: string;
}

const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const draftOf = (rule: FleetChangeRule): Draft => ({
  id: rule.id,
  tag: rule.tag,
  requires: rule.requires,
  zone: rule.window?.timeZone ?? browserZone(),
  days: (rule.window?.days ?? [1, 2, 3, 4, 5]).map((day) => String(day) as Weekday),
  from: hhmm(rule.window?.startMinute ?? 22 * 60),
  to: rule.window === null ? '23:00' : rule.window.endMinute === 1440 ? '24:00' : hhmm(rule.window.endMinute),
});

/** The rules the drafts stand for, or null when a window's hours are not times. */
function rulesOf(drafts: readonly Draft[]): readonly FleetChangeRule[] | null {
  const rules: FleetChangeRule[] = [];
  for (const draft of drafts) {
    if (draft.requires === 'ask') {
      rules.push({ id: draft.id, tag: draft.tag.trim().toLowerCase(), requires: 'ask', window: null });
      continue;
    }
    const start = minutesOf(draft.from);
    const end = minutesOf(draft.to, true);
    if (start === null || end === null) return null;
    rules.push({
      id: draft.id,
      tag: draft.tag.trim().toLowerCase(),
      requires: 'window',
      window: { timeZone: draft.zone.trim(), days: draft.days.map(Number), startMinute: start, endMinute: end },
    });
  }
  return rules;
}

export function RulesDialog(props: {
  readonly rules: readonly FleetChangeRule[];
  readonly machines: ReadonlyMap<string, string>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { preview, apply } = usePolicyChange();
  const [drafts, setDrafts] = useState<readonly Draft[]>(props.rules.map(draftOf));
  const [previewed, setPreviewed] = useState<{ readonly key: string; readonly result: FleetPolicyDryRun } | null>(null);
  const rules = rulesOf(drafts);
  const key = JSON.stringify(rules);
  const current = previewed?.key === key ? previewed.result : null;
  const update = (index: number, patch: Partial<Draft>) => {
    setDrafts((all) => all.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  };
  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title={t('fleetPolicy.rules.dialogTitle')}
      description={t('fleetPolicy.rules.dialogDescription')}
      size="lg"
      footer={
        <Inline gap="2" wrap>
          <Button
            variant="secondary"
            disabled={rules === null}
            loading={preview.isPending}
            onClick={() => {
              if (rules === null) return;
              preview.mutate(
                { machineId: null, rules },
                {
                  onSuccess: (result) => {
                    setPreviewed({ key, result });
                  },
                },
              );
            }}
          >
            {t('fleetPolicy.rules.preview')}
          </Button>
          <Button
            disabled={rules === null || current?.problem !== null}
            loading={apply.isPending}
            onClick={() => {
              if (rules === null) return;
              apply.mutate(
                { machineId: null, rules },
                {
                  onSuccess: () => {
                    props.onOpenChange(false);
                  },
                },
              );
            }}
          >
            {t('fleetPolicy.rules.apply')}
          </Button>
        </Inline>
      }
    >
      <Stack gap="4">
        {drafts.map((row, index) => (
          <Stack key={row.id} gap="2" role="group" aria-label={(row.tag === '' ? row.id : row.tag) as CopyText}>
            <TextField
              label={t('fleetPolicy.rules.tag')}
              value={row.tag}
              onChange={(tag) => {
                update(index, { tag });
              }}
            />
            <Select<'ask' | 'window'>
              label={t('fleetPolicy.rules.requires')}
              value={row.requires}
              options={[
                { value: 'ask', label: t('fleetPolicy.rules.requiresAsk') },
                { value: 'window', label: t('fleetPolicy.rules.requiresWindow') },
              ]}
              onChange={(requires) => {
                update(index, { requires });
              }}
            />
            {row.requires === 'window' ? (
              <Stack gap="2">
                <TextField
                  label={t('fleetPolicy.rules.zone')}
                  value={row.zone}
                  onChange={(zone) => {
                    update(index, { zone });
                  }}
                />
                <CheckboxGroup<Weekday>
                  label={t('fleetPolicy.rules.days')}
                  columns={2}
                  groups={[
                    {
                      id: 'days',
                      options: WEEKDAYS.map((day) => ({
                        value: day,
                        label: t(`fleet.board.schedule.weekday.d${day}`),
                      })),
                    },
                  ]}
                  value={row.days}
                  onChange={(days) => {
                    update(index, { days });
                  }}
                />
                <TextField
                  label={t('fleetPolicy.rules.from')}
                  value={row.from}
                  onChange={(from) => {
                    update(index, { from });
                  }}
                />
                <TextField
                  label={t('fleetPolicy.rules.to')}
                  value={row.to}
                  onChange={(to) => {
                    update(index, { to });
                  }}
                />
              </Stack>
            ) : null}
            <Inline>
              <Button
                size="sm"
                variant="ghost"
                icon="trash"
                onClick={() => {
                  setDrafts((all) => all.filter((_, at) => at !== index));
                }}
              >
                {t('fleetPolicy.rules.remove', { tag: row.tag === '' ? row.id : row.tag })}
              </Button>
            </Inline>
          </Stack>
        ))}
        <Inline>
          <Button
            size="sm"
            variant="secondary"
            icon="plus"
            onClick={() => {
              setDrafts((all) => [
                ...all,
                { ...draftOf({ id: `r${String(Date.now() % 1_000_000)}`, tag: '', requires: 'ask', window: null }) },
              ]);
            }}
          >
            {t('fleetPolicy.rules.add')}
          </Button>
        </Inline>
        {current === null ? null : <DryRunView dryRun={current} labels={props.machines} />}
      </Stack>
    </Dialog>
  );
}
