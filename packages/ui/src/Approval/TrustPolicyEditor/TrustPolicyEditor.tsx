/**
 * TrustPolicyEditor — one trust policy, controlled: the level (four radios, each explained), per-tool overrides (a
 * tool name and its own level), and three limits that only ever make it ask MORE: a spend cap, a rate cap and quiet
 * hours (each behind a switch). `readOnly` shows an organisation policy to a member who cannot change it.
 * The levels and how a decision is reached: src/api/contract/approval-trust.ts (evaluateTrust).
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { TrustLevel } from '../../contract/app-contract.generated.ts';
import type { TrustPolicyDraft, TrustPolicyEditorProps } from '../../types.ts';
import { Button } from '../../Button/Button.tsx';
import { IconButton } from '../../IconButton/IconButton.tsx';
import { NumberField } from '../../NumberField/NumberField.tsx';
import { RadioGroup } from '../../RadioGroup/RadioGroup.tsx';
import { Select } from '../../Select/Select.tsx';
import { Switch } from '../../Switch/Switch.tsx';
import { Text } from '../../Text/Text.tsx';
import { TextField } from '../../TextField/TextField.tsx';
import { TimeField } from '../../TimeField/TimeField.tsx';
import styles from './TrustPolicyEditor.module.css';

const LEVELS = ['autonomous', 'ask_risky', 'ask_all', 'dry_run'] as const satisfies readonly TrustLevel[];
const MICROS = 1_000_000;
const DEFAULT_SPEND = { amountMicros: 50 * MICROS, currency: 'USD' } as const;
const DEFAULT_RATE = { count: 20, perMinutes: 60 } as const;
const DEFAULT_QUIET = { start: '22:00', end: '07:00' } as const;

const levelOptions = () =>
  LEVELS.map((level) => ({
    value: level,
    label: t(`ui.approval.trust.levels.${level}.label`),
    description: t(`ui.approval.trust.levels.${level}.description`),
  }));

const levelSelectOptions = () =>
  LEVELS.map((level) => ({ value: level, label: t(`ui.approval.trust.levels.${level}.label`) }));

const isLevel = (value: string): value is TrustLevel => (LEVELS as readonly string[]).includes(value);

/** The person's own time zone, for a new quiet-hours window. */
const localZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function TrustPolicyEditor({ label, value, onChange, readOnly = false, tools = [] }: TrustPolicyEditorProps) {
  const id = useId();
  const set = (patch: Partial<TrustPolicyDraft>) => {
    onChange({ ...value, ...patch });
  };
  const setOverride = (index: number, patch: Partial<TrustPolicyDraft['toolOverrides'][number]>) => {
    set({ toolOverrides: value.toolOverrides.map((row, at) => (at === index ? { ...row, ...patch } : row)) });
  };
  const unused = tools.find((tool) => !value.toolOverrides.some((row) => row.tool === tool));
  return (
    <div role="group" aria-labelledby={id} className={styles['editor']} data-ui="trust-policy-editor">
      <span id={id} className={styles['legend']}>
        {label}
      </span>
      {readOnly ? (
        <Text as="p" size="sm" tone="muted">
          {t('ui.approval.trust.readOnly')}
        </Text>
      ) : null}
      <RadioGroup
        label={t('ui.approval.trust.level')}
        value={value.level}
        options={levelOptions()}
        onChange={(level) => {
          set({ level });
        }}
        disabled={readOnly}
      />

      <div role="group" aria-label={t('ui.approval.trust.overrides')} className={styles['section']}>
        <Text as="p" size="sm" weight="semibold">
          {t('ui.approval.trust.overrides')}
        </Text>
        {value.toolOverrides.length === 0 ? (
          <Text as="p" size="sm" tone="muted">
            {t('ui.approval.trust.overridesEmpty')}
          </Text>
        ) : (
          <ul className={styles['overrides']}>
            {value.toolOverrides.map((row, index) => (
              <li key={index} className={styles['override']}>
                <span className={styles['grow']}>
                  <TextField
                    label={t('ui.approval.trust.tool')}
                    value={row.tool}
                    onChange={(tool) => {
                      setOverride(index, { tool });
                    }}
                    disabled={readOnly}
                  />
                </span>
                <span className={styles['grow']}>
                  <Select
                    label={t('ui.approval.trust.toolLevel', { tool: row.tool })}
                    value={row.level}
                    options={levelSelectOptions()}
                    onChange={(level: string) => {
                      if (isLevel(level)) setOverride(index, { level });
                    }}
                    disabled={readOnly}
                  />
                </span>
                {readOnly ? null : (
                  <IconButton
                    icon="trash"
                    variant="ghost"
                    label={t('ui.approval.trust.removeOverride', { tool: row.tool })}
                    onClick={() => {
                      set({ toolOverrides: value.toolOverrides.filter((_, at) => at !== index) });
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {readOnly ? null : (
          <span>
            <Button
              size="sm"
              variant="ghost"
              icon="plus"
              onClick={() => {
                set({
                  toolOverrides: [
                    ...value.toolOverrides,
                    { tool: unused ?? t('ui.approval.trust.newTool'), level: 'ask_all' },
                  ],
                });
              }}
            >
              {t('ui.approval.trust.addOverride')}
            </Button>
          </span>
        )}
      </div>

      <div role="group" aria-label={t('ui.approval.trust.spendCap')} className={styles['section']}>
        <Switch
          label={t('ui.approval.trust.spendCapOn')}
          checked={value.spendCap !== null}
          onChange={(on) => {
            set({ spendCap: on ? DEFAULT_SPEND : null });
          }}
          disabled={readOnly}
        />
        {value.spendCap === null ? null : (
          <div className={styles['row']}>
            <span className={styles['grow']}>
              <NumberField
                label={t('ui.approval.trust.spendAmount')}
                value={value.spendCap.amountMicros / MICROS}
                min={0}
                onChange={(amount) => {
                  if (value.spendCap !== null) {
                    set({ spendCap: { ...value.spendCap, amountMicros: Math.round((amount ?? 0) * MICROS) } });
                  }
                }}
                disabled={readOnly}
              />
            </span>
            <span className={styles['grow']}>
              <TextField
                label={t('ui.approval.trust.currency')}
                value={value.spendCap.currency}
                onChange={(currency) => {
                  if (value.spendCap !== null)
                    set({ spendCap: { ...value.spendCap, currency: currency.toUpperCase() } });
                }}
                disabled={readOnly}
              />
            </span>
          </div>
        )}
      </div>

      <div role="group" aria-label={t('ui.approval.trust.rateCap')} className={styles['section']}>
        <Switch
          label={t('ui.approval.trust.rateCapOn')}
          checked={value.rateCap !== null}
          onChange={(on) => {
            set({ rateCap: on ? DEFAULT_RATE : null });
          }}
          disabled={readOnly}
        />
        {value.rateCap === null ? null : (
          <div className={styles['row']}>
            <span className={styles['grow']}>
              <NumberField
                label={t('ui.approval.trust.rateCount')}
                value={value.rateCap.count}
                min={1}
                step={1}
                onChange={(count) => {
                  if (value.rateCap !== null) set({ rateCap: { ...value.rateCap, count: Math.max(1, count ?? 1) } });
                }}
                disabled={readOnly}
              />
            </span>
            <span className={styles['grow']}>
              <NumberField
                label={t('ui.approval.trust.ratePer')}
                value={value.rateCap.perMinutes}
                min={1}
                step={1}
                onChange={(perMinutes) => {
                  if (value.rateCap !== null) {
                    set({ rateCap: { ...value.rateCap, perMinutes: Math.max(1, perMinutes ?? 1) } });
                  }
                }}
                disabled={readOnly}
              />
            </span>
          </div>
        )}
      </div>

      <div role="group" aria-label={t('ui.approval.trust.quietHours')} className={styles['section']}>
        <Switch
          label={t('ui.approval.trust.quietHoursOn')}
          checked={value.quietHours !== null}
          onChange={(on) => {
            set({ quietHours: on ? { ...DEFAULT_QUIET, timeZone: localZone() } : null });
          }}
          disabled={readOnly}
        />
        {value.quietHours === null ? null : (
          <div className={styles['row']}>
            <span className={styles['grow']}>
              <TimeField
                label={t('ui.approval.trust.quietStart')}
                value={value.quietHours.start}
                onChange={(start) => {
                  if (value.quietHours !== null && start !== null) set({ quietHours: { ...value.quietHours, start } });
                }}
                disabled={readOnly}
              />
            </span>
            <span className={styles['grow']}>
              <TimeField
                label={t('ui.approval.trust.quietEnd')}
                value={value.quietHours.end}
                onChange={(end) => {
                  if (value.quietHours !== null && end !== null) set({ quietHours: { ...value.quietHours, end } });
                }}
                disabled={readOnly}
              />
            </span>
            <span className={styles['grow']}>
              <TextField
                label={t('ui.approval.trust.timeZone')}
                value={value.quietHours.timeZone}
                onChange={(timeZone) => {
                  if (value.quietHours !== null) set({ quietHours: { ...value.quietHours, timeZone } });
                }}
                disabled={readOnly}
              />
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
