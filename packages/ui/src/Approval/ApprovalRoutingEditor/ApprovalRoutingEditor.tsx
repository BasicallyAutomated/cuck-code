/**
 * ApprovalRoutingEditor — where requests go when nobody answers, controlled: escalate after N minutes to a person or
 * role; hand new requests to someone until a date (delegation); how long a request waits before it expires (it is
 * then rejected, unless it is low risk and says otherwise); and whether low-risk requests can be approved in one tap
 * (from a notification or the phone's quick review; riskier ones always open first, and need sign-in).
 */
import { t } from '../../adapters/strings.ts';
import type { ApprovalRouteTarget, ApprovalRoutingDraft, ApprovalRoutingEditorProps } from '../../types.ts';
import { DatePicker } from '../../DatePicker/DatePicker.tsx';
import { NumberField } from '../../NumberField/NumberField.tsx';
import { Select } from '../../Select/Select.tsx';
import { Switch } from '../../Switch/Switch.tsx';
import styles from './ApprovalRoutingEditor.module.css';

const DEFAULT_ESCALATE_MINUTES = 30;
const DELEGATE_DAYS = 7;
const DAY_MS = 86_400_000;

const targetKey = (target: ApprovalRouteTarget): string => `${target.kind}:${target.id}`;

const targetLabel = (target: ApprovalRouteTarget) =>
  target.kind === 'role'
    ? t('ui.approval.routing.role', { name: target.name })
    : t('ui.approval.data', { text: target.name });

/** The end of a picked day, in the person's own time zone, as a timestamp. */
const endOfDay = (date: string): string => new Date(`${date}T23:59:59`).toISOString();

/** The picked day of a timestamp, in the person's own time zone. */
function dayOf(timestamp: string): string {
  const at = new Date(timestamp);
  if (Number.isNaN(at.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(at.getFullYear())}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export function ApprovalRoutingEditor({ value, onChange, targets, disabled = false }: ApprovalRoutingEditorProps) {
  const set = (patch: Partial<ApprovalRoutingDraft>) => {
    onChange({ ...value, ...patch });
  };
  const options = targets.map((target) => ({ value: targetKey(target), label: targetLabel(target) }));
  const byKey = (key: string) => targets.find((target) => targetKey(target) === key) ?? null;
  const first = targets[0] ?? null;
  return (
    <div className={styles['editor']} data-ui="approval-routing-editor">
      <div className={styles['section']}>
        <Switch
          label={t('ui.approval.routing.escalate')}
          checked={value.escalateAfterMinutes !== null}
          disabled={disabled || first === null}
          onChange={(on) => {
            set(
              on
                ? { escalateAfterMinutes: DEFAULT_ESCALATE_MINUTES, escalateTo: value.escalateTo ?? first }
                : { escalateAfterMinutes: null, escalateTo: null },
            );
          }}
        />
        {value.escalateAfterMinutes === null ? null : (
          <div className={styles['row']}>
            <span className={styles['grow']}>
              <NumberField
                label={t('ui.approval.routing.escalateAfter')}
                value={value.escalateAfterMinutes}
                min={1}
                step={1}
                disabled={disabled}
                onChange={(minutes) => {
                  set({ escalateAfterMinutes: Math.max(1, minutes ?? 1) });
                }}
              />
            </span>
            <span className={styles['grow']}>
              <Select
                label={t('ui.approval.routing.escalateTo')}
                value={value.escalateTo === null ? '' : targetKey(value.escalateTo)}
                options={options}
                disabled={disabled}
                onChange={(key: string) => {
                  set({ escalateTo: byKey(key) });
                }}
              />
            </span>
          </div>
        )}
      </div>

      <div className={styles['section']}>
        <Switch
          label={t('ui.approval.routing.delegate')}
          checked={value.delegate !== null}
          disabled={disabled || first === null}
          onChange={(on) => {
            set({
              delegate:
                on && first !== null
                  ? { to: first, until: new Date(Date.now() + DELEGATE_DAYS * DAY_MS).toISOString() }
                  : null,
            });
          }}
        />
        {value.delegate === null ? null : (
          <div className={styles['row']}>
            <span className={styles['grow']}>
              <Select
                label={t('ui.approval.routing.delegateTo')}
                value={targetKey(value.delegate.to)}
                options={options}
                disabled={disabled}
                onChange={(key: string) => {
                  const to = byKey(key);
                  if (to !== null && value.delegate !== null) set({ delegate: { ...value.delegate, to } });
                }}
              />
            </span>
            <span className={styles['grow']}>
              <DatePicker
                label={t('ui.approval.routing.delegateUntil')}
                value={dayOf(value.delegate.until) || null}
                disabled={disabled}
                onChange={(date) => {
                  if (date !== null && value.delegate !== null) {
                    set({ delegate: { ...value.delegate, until: endOfDay(date) } });
                  }
                }}
              />
            </span>
          </div>
        )}
      </div>

      <NumberField
        label={t('ui.approval.routing.expiry')}
        description={t('ui.approval.routing.expiryDescription')}
        value={value.defaultExpiryMinutes}
        min={1}
        step={1}
        disabled={disabled}
        onChange={(minutes) => {
          set({ defaultExpiryMinutes: Math.max(1, minutes ?? 1) });
        }}
      />

      <Switch
        label={t('ui.approval.routing.oneTap')}
        description={t('ui.approval.routing.oneTapDescription')}
        checked={value.lowRiskOneTap}
        disabled={disabled}
        onChange={(lowRiskOneTap) => {
          set({ lowRiskOneTap });
        }}
      />
    </div>
  );
}
