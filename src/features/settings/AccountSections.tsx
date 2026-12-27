/**
 * The server-backed rows — General › Chat and Notifications, Privacy › Data & privacy — rendered from the settings
 * model through the dialog's SettingsStore. Each section's rows sit in their own StateView (loading, error with
 * retry, the server's defaults when none are stored); the dialog frames them in a titled section.
 */
import { memo, useMemo } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { Settings } from '../../api/contract/index.ts';
import { SystemNotificationsSection } from '../../app/shell/notifications/SystemNotificationsSection.tsx';
import { useCopy, type CopyKey } from '../../copy/index.ts';
import { Checkbox, SettingRow, StateView, Switch, type AsyncState } from '@cuckcode/ui';
import { ACCOUNT_SECTIONS, readSetting, type AccountSettingRow, type AnySettingField } from './settings-model.ts';
import { useSettingsStore } from './settings-store.ts';

type AccountSectionId = (typeof ACCOUNT_SECTIONS)[number]['id'];

/**
 * One server-backed section's rows. The store holds every section; this reads its own section's values, so a toggle
 * elsewhere (or the server confirming one) leaves these rows as they are: the view below re-renders only when its
 * own values or the load state change.
 */
export function AccountRows({ sectionId }: { readonly sectionId: AccountSectionId }) {
  const { state, change } = useSettingsStore();
  const section = ACCOUNT_SECTIONS.find((entry) => entry.id === sectionId);
  const values = state.status === 'success' && section !== undefined ? sectionValues(state.data, section) : '';
  // Same load state and same values: the same object, so the memo view below skips. Until a success, the store's
  // own state (loading, or an error with its retry) is shown as it is.
  const unsettled = state.status === 'success' ? null : state;
  const view = useMemo<AsyncState<string>>(() => unsettled ?? { status: 'success', data: values }, [unsettled, values]);
  if (section === undefined) return null;
  return <AccountRowsView section={section} state={view} change={change} />;
}

/** A section's values as one string ("101"), what its rows show. */
const sectionValues = (settings: Settings, section: (typeof ACCOUNT_SECTIONS)[number]): string =>
  section.rows.map((row: AccountSettingRow) => (readSetting(settings, row) ? '1' : '0')).join('');

/**
 * Each section's region name. General holds two server-backed sections (Chat, Notifications), so each region is named
 * on its own: two regions sharing one name read as one to a screen reader's landmark list.
 */
const REGION_LABEL = {
  general: 'settings.account.label',
  notifications: 'settings.account.notificationsLabel',
  dataPrivacy: 'settings.account.dataPrivacyLabel',
} as const satisfies Record<AccountSectionId, CopyKey>;

const AccountRowsView = memo(function AccountRowsView({
  section,
  state,
  change,
}: {
  readonly section: (typeof ACCOUNT_SECTIONS)[number];
  readonly state: AsyncState<string>;
  readonly change: (field: AnySettingField, value: boolean) => void;
}) {
  const t = useCopy();
  return (
    <StateView state={state} label={t(REGION_LABEL[section.id])} errorTitle={t('settings.account.errorTitle')}>
      {(values: string) =>
        section.rows.map((row: AccountSettingRow, index) => (
          <SettingRow key={row.key}>
            <SettingControl row={row} checked={values[index] === '1'} onChange={change} />
          </SettingRow>
        ))
      }
    </StateView>
  );
});

/** General › Chat. */
export const ChatRows = () => <AccountRows sectionId="general" />;

/** Privacy › Data & privacy. */
export const DataPrivacyRows = () => <AccountRows sectionId="dataPrivacy" />;

/** General › Notifications: the account's switches, then this device's system notifications where it has them. */
export function NotificationsRows() {
  return (
    <>
      <AccountRows sectionId="notifications" />
      {CAPABILITIES.notifications.center && CAPABILITIES.notifications.osNotifications ? (
        <SystemNotificationsSection />
      ) : null}
    </>
  );
}

interface SettingControlProps {
  readonly row: AccountSettingRow;
  readonly checked: boolean;
  readonly onChange: (field: AnySettingField, value: boolean) => void;
}

/** Memo: a toggle re-renders its own control, not its neighbours (the store's change callback is stable). */
const SettingControl = memo(function SettingControl({ row, checked, onChange }: SettingControlProps) {
  const t = useCopy();
  const props = {
    // The description belongs to the control (aria-describedby), not just to the row's layout.
    label: t(row.labelKey),
    description: t(row.descriptionKey),
    checked,
    onChange: (value: boolean) => {
      onChange(row, value);
    },
  };
  return row.control === 'switch' ? <Switch {...props} /> : <Checkbox {...props} />;
});
