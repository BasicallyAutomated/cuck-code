/** The SettingsStore's context and reader (the provider is ./SettingsStore.tsx, which says what it holds). */
import { createContext, use } from 'react';
import type { Settings } from '../../api/contract/index.ts';
import type { AsyncState } from '@cuckcode/ui';
import type { AnySettingField } from './settings-model.ts';

export interface SettingsStore {
  /** The server's settings with every unanswered change on top, as a StateView state (retry re-reads). */
  readonly state: AsyncState<Settings>;
  readonly change: (field: AnySettingField, value: boolean) => void;
}

export const SettingsStoreContext = createContext<SettingsStore | null>(null);

export function useSettingsStore(): SettingsStore {
  const store = use(SettingsStoreContext);
  if (store === null) throw new Error('useSettingsStore: render inside SettingsStoreProvider');
  return store;
}
