/**
 * The spend tripwire's editor: whether it watches at all, each rule's amount, window and switch, and the quiet time
 * after a resume. The rules are the ones in force (the defaults until an admin saves: $15 in any 15 minutes, $40 in
 * any hour); their ids are kept, so a trip's history still names them.
 */
import { useState } from 'react';
import type { SpendTripwireRule, SpendTripwireStatus, UpdateSpendTripwireRequest } from '../../api/contract/index.ts';
import { FormDialog, NumberField, Select, Stack, Switch, Text, type FormFieldError } from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import { windowWords } from './labels.ts';

/** The windows offered (minutes): five minutes to a day. A saved window outside them stays offered. */
const WINDOWS: readonly number[] = [5, 10, 15, 30, 60, 120, 240, 1440];

export interface TripwireDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly status: SpendTripwireStatus;
  readonly pending: boolean;
  readonly onSave: (body: UpdateSpendTripwireRequest) => void;
}

interface RuleDraft extends Omit<SpendTripwireRule, 'maxUsd'> {
  readonly maxUsd: number | null;
}

export function TripwireDialog({ open, onOpenChange, status, pending, onSave }: TripwireDialogProps) {
  const t = useCopy();
  const [enabled, setEnabled] = useState(status.settings.enabled);
  const [rules, setRules] = useState<readonly RuleDraft[]>(() =>
    status.rules.map(({ id, windowMinutes, maxUsd, enabled: on }) => ({ id, windowMinutes, maxUsd, enabled: on })),
  );
  const [grace, setGrace] = useState<number | null>(status.resumeGraceMinutes);
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const change = (index: number, patch: Partial<RuleDraft>) => {
    setRules((current) => current.map((rule, at) => (at === index ? { ...rule, ...patch } : rule)));
    setErrors([]);
  };
  const errorOf = (fieldId: string) => errors.find((error) => error.fieldId === fieldId)?.message;

  const graceError = errorOf('tripwire-grace');

  const submit = () => {
    const found: FormFieldError[] = [];
    rules.forEach((rule, index) => {
      if (rule.maxUsd === null || !(rule.maxUsd > 0))
        found.push({ fieldId: `tripwire-amount-${String(index)}`, message: t('spend.tripwire.dialog.errors.amount') });
    });
    if (grace === null || grace < 0 || grace > 1440 || !Number.isInteger(grace))
      found.push({ fieldId: 'tripwire-grace', message: t('spend.tripwire.dialog.errors.grace') });
    setErrors(found);
    if (found.length > 0 || grace === null) return;
    onSave({
      enabled,
      resumeGraceMinutes: grace,
      rules: rules.map((rule) => ({ ...rule, maxUsd: rule.maxUsd ?? 0 })),
    });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('spend.tripwire.dialog.title')}
      submitLabel={t('spend.tripwire.dialog.submit')}
      onSubmit={submit}
      errors={errors}
      pending={pending}
    >
      <Stack gap="5">
        <Switch
          label={t('spend.tripwire.dialog.enabled')}
          description={t('spend.tripwire.dialog.enabledHelp')}
          checked={enabled}
          onChange={setEnabled}
        />
        {rules.map((rule, index) => {
          const amountId = `tripwire-amount-${String(index)}`;
          const amountError = errorOf(amountId);
          const windows = WINDOWS.includes(rule.windowMinutes) ? WINDOWS : [...WINDOWS, rule.windowMinutes];
          return (
            <Stack key={rule.id} gap="3" role="group" aria-labelledby={`tripwire-rule-${String(index)}`}>
              <Text weight="semibold" id={`tripwire-rule-${String(index)}`}>
                {t('spend.tripwire.dialog.rule', { n: String(index + 1) })}
              </Text>
              <NumberField
                id={amountId}
                label={t('spend.tripwire.dialog.amount')}
                value={rule.maxUsd}
                min={0}
                step={1}
                format={{ kind: 'currency', currency: 'USD' }}
                disabled={!enabled}
                {...(amountError === undefined ? {} : { error: amountError })}
                onChange={(maxUsd) => {
                  change(index, { maxUsd });
                }}
              />
              <Select<string>
                id={`tripwire-window-${String(index)}`}
                label={t('spend.tripwire.dialog.window')}
                value={String(rule.windowMinutes)}
                disabled={!enabled}
                options={[...windows]
                  .sort((a, b) => a - b)
                  .map((minutes) => ({
                    value: String(minutes),
                    label: t('spend.verbatim', { text: windowWords(minutes) }),
                  }))}
                onChange={(value) => {
                  change(index, { windowMinutes: Number(value) });
                }}
              />
              <Switch
                label={t('spend.tripwire.dialog.ruleEnabled')}
                checked={rule.enabled}
                disabled={!enabled}
                onChange={(on) => {
                  change(index, { enabled: on });
                }}
              />
            </Stack>
          );
        })}
        <NumberField
          id="tripwire-grace"
          label={t('spend.tripwire.dialog.grace')}
          description={t('spend.tripwire.dialog.graceHelp')}
          value={grace}
          min={0}
          max={1440}
          step={5}
          {...(graceError === undefined ? {} : { error: graceError })}
          onChange={setGrace}
        />
      </Stack>
    </FormDialog>
  );
}
