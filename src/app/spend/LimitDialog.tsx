/**
 * The limit editor: what a limit applies to (the app, a project, a system, a model, an AI account), dollars or
 * tokens, its window, what happens at 100% (defaulting by scope, `defaultActionFor`), when it warns, whether a
 * dollar limit counts a subscription's equivalent cost, and whether it is on. A dollar limit over a scope with
 * unpriced calls suggests a token limit, which counts every call. A folded limit (an AI account's budget, the app's
 * monthly ceiling) keeps its scope and action: only its amount, window and switch change here.
 */
import { useState } from 'react';
import {
  defaultActionFor,
  SPEND_LIMIT_DEFAULT_WARN_PCT,
  SPEND_SYSTEM_KEYS,
  type SpendLimit,
  type SpendLimitAction,
  type SpendLimitInput,
  type SpendLimitPatch,
  type SpendLimitScopeKind,
  type SpendLimitWindow,
} from '../../api/contract/index.ts';
import {
  Button,
  Callout,
  FormDialog,
  Inline,
  NumberField,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  type FormFieldError,
  type SelectOption,
} from '@cuckcode/ui';
import { useCopy } from '../../copy/index.ts';
import { formatCount, pluralForm } from '../shell/index.ts';
import { asCopy, formatTokens, systemLabel } from './labels.ts';
import { draftOf, inputOf, patchOf, type Draft, type Unit } from './limit-draft.ts';

export interface ScopeOption {
  readonly id: string;
  readonly label: string;
}

/** What the editor offers per scope kind (the projects, models and accounts the reports know). */
export interface ScopeOptions {
  readonly project: readonly ScopeOption[];
  readonly model: readonly ScopeOption[];
  readonly account: readonly ScopeOption[];
}

export interface Unpriced {
  readonly calls: number;
  readonly tokens: number;
}

export interface LimitDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Null: a new limit. */
  readonly limit: SpendLimit | null;
  readonly options: ScopeOptions;
  /** The unpriced calls a scope had in the shown period (what a dollar limit could not count). */
  readonly unpricedFor: (kind: SpendLimitScopeKind, id: string | null) => Unpriced;
  readonly pending: boolean;
  readonly onCreate: (input: SpendLimitInput) => void;
  readonly onUpdate: (patch: SpendLimitPatch) => void;
}

const SCOPE_KINDS: readonly SpendLimitScopeKind[] = ['app', 'project', 'system', 'model', 'account'];
const WINDOWS: readonly SpendLimitWindow[] = ['day', 'week', 'month'];
const ACTIONS: readonly SpendLimitAction[] = ['stop', 'downgrade', 'warn'];

function useScopeIdOptions(kind: SpendLimitScopeKind, options: ScopeOptions): SelectOption<string>[] {
  switch (kind) {
    case 'app':
      return [];
    case 'system':
      return SPEND_SYSTEM_KEYS.filter((key) => key !== 'other').map((key) => ({ value: key, label: systemLabel(key) }));
    case 'project':
    case 'model':
    case 'account':
      return options[kind].map((option) => ({ value: option.id, label: asCopy(option.label) }));
  }
}

export function LimitDialog(props: LimitDialogProps) {
  const { open, onOpenChange, limit, options, unpricedFor, pending, onCreate, onUpdate } = props;
  const t = useCopy();
  const [draft, setDraft] = useState<Draft>(() => draftOf(limit));
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const editing = limit !== null;
  const folded = limit !== null && limit.source !== 'limit';
  const change = (patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setErrors([]);
  };
  const scopeIds = useScopeIdOptions(draft.scopeKind, options);
  const scopeId = draft.scopeKind === 'app' ? null : draft.scopeId;
  const defaultAction = defaultActionFor(draft.scopeKind, scopeId);
  const action = draft.action ?? defaultAction;
  const unpriced = unpricedFor(draft.scopeKind, scopeId);
  const amountError = errors.find((error) => error.fieldId === 'spend-limit-amount')?.message;
  const scopeError = errors.find((error) => error.fieldId === 'spend-limit-scope-id')?.message;

  const submit = () => {
    const found: FormFieldError[] = [];
    if (!editing && draft.scopeKind !== 'app' && draft.scopeId === null)
      found.push({ fieldId: 'spend-limit-scope-id', message: t('spend.editor.errors.scopeId') });
    if (draft.amount === null || !(draft.amount > 0))
      found.push({ fieldId: 'spend-limit-amount', message: t('spend.editor.errors.amount') });
    setErrors(found);
    if (found.length > 0 || draft.amount === null) return;
    if (limit === null) onCreate(inputOf(draft, draft.amount));
    else onUpdate(patchOf(limit, draft, draft.amount));
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? t('spend.editor.titleEdit') : t('spend.editor.titleNew')}
      submitLabel={editing ? t('spend.editor.submitEdit') : t('spend.editor.submitNew')}
      onSubmit={submit}
      errors={errors}
      pending={pending}
    >
      <Stack gap="4">
        {folded ? (
          <Callout tone="neutral" icon="info">
            {t(`spend.editor.folded.${limit.source === 'account-budget' ? 'account' : 'policy'}`)}
          </Callout>
        ) : null}
        <Select<SpendLimitScopeKind>
          id="spend-limit-scope"
          label={t('spend.editor.scopeKind')}
          value={draft.scopeKind}
          disabled={editing}
          options={SCOPE_KINDS.map((kind) => ({ value: kind, label: t(`spend.editor.scopeKinds.${kind}`) }))}
          onChange={(scopeKind) => {
            change({ scopeKind, scopeId: null, action: null });
          }}
        />
        {draft.scopeKind === 'app' ? null : (
          <Select<string>
            id="spend-limit-scope-id"
            label={t('spend.editor.scopeId')}
            value={draft.scopeId ?? ''}
            disabled={editing}
            {...(scopeError === undefined ? {} : { error: scopeError })}
            options={[
              { value: '', label: t('spend.editor.choose') },
              ...scopeIds,
              ...(draft.scopeId !== null && !scopeIds.some((option) => option.value === draft.scopeId)
                ? [{ value: draft.scopeId, label: asCopy(draft.scopeId) }]
                : []),
            ]}
            onChange={(value) => {
              change({ scopeId: value === '' ? null : value, action: null });
            }}
          />
        )}
        <SegmentedControl<Unit>
          label={t('spend.editor.unit')}
          value={draft.unit}
          options={[
            { value: 'usd', label: t('spend.editor.units.usd') },
            { value: 'tokens', label: t('spend.editor.units.tokens') },
          ]}
          onChange={(unit) => {
            change({ unit });
          }}
        />
        {draft.unit === 'usd' && unpriced.calls > 0 && unpriced.tokens > 0 ? (
          <Callout tone="warning" icon="warning">
            <Stack gap="2">
              <Text>
                {t(`spend.editor.suggestTokens.${pluralForm(unpriced.calls)}`, {
                  count: formatCount(unpriced.calls),
                  tokens: formatTokens(unpriced.tokens),
                })}
              </Text>
              <Inline>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    change({ unit: 'tokens', amount: null });
                  }}
                >
                  {t('spend.editor.useTokens')}
                </Button>
              </Inline>
            </Stack>
          </Callout>
        ) : null}
        <NumberField
          id="spend-limit-amount"
          label={draft.unit === 'usd' ? t('spend.editor.amountUsd') : t('spend.editor.amountTokens')}
          value={draft.amount}
          min={0}
          step={draft.unit === 'usd' ? 1 : 10_000}
          {...(draft.unit === 'usd' ? { format: { kind: 'currency', currency: 'USD' } as const } : {})}
          {...(amountError === undefined ? {} : { error: amountError })}
          onChange={(amount) => {
            change({ amount });
          }}
        />
        <Select<SpendLimitWindow>
          id="spend-limit-window"
          label={t('spend.editor.window')}
          value={draft.window}
          options={WINDOWS.map((window) => ({ value: window, label: t(`spend.editor.windows.${window}`) }))}
          onChange={(window) => {
            change({ window });
          }}
        />
        <Select<SpendLimitAction>
          id="spend-limit-action"
          label={t('spend.editor.action')}
          description={t(`spend.editor.actionHelp.${action}`)}
          value={action}
          disabled={folded}
          options={ACTIONS.map((value) => ({
            value,
            label:
              value === defaultAction
                ? t('spend.editor.actionDefault', { action: t(`spend.limits.action.${value}`) })
                : t(`spend.limits.action.${value}`),
          }))}
          onChange={(next) => {
            change({ action: next });
          }}
        />
        <NumberField
          id="spend-limit-warn"
          label={t('spend.editor.warnPct')}
          description={t('spend.editor.warnPctHelp')}
          value={draft.warnPct / 100}
          min={0.01}
          max={1}
          step={0.05}
          format={{ kind: 'percent' }}
          onChange={(value) => {
            change({ warnPct: value === null ? SPEND_LIMIT_DEFAULT_WARN_PCT : Math.round(value * 100) });
          }}
        />
        {draft.unit === 'usd' ? (
          <Switch
            label={t('spend.editor.includeEquivalent')}
            description={t('spend.editor.includeEquivalentHelp')}
            checked={draft.includeEquivalent}
            onChange={(includeEquivalent) => {
              change({ includeEquivalent });
            }}
          />
        ) : null}
        <Switch
          label={t('spend.editor.enabled')}
          checked={draft.enabled}
          onChange={(enabled) => {
            change({ enabled });
          }}
        />
      </Stack>
    </FormDialog>
  );
}
