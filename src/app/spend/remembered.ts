/**
 * The period the Spending tab opened on last, on this device (`STORAGE_KEYS.spendPeriod`: `app.v1.` here,
 * `cuck.hub.v1.` in the hosted build). Storage that is blocked, full or throwing reads as nothing remembered and
 * writes nothing (src/lib/storage.ts never throws).
 */
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { safeLocalStorage, type SafeStorage } from '../../lib/storage.ts';
import { isSpendPeriod, type SpendPeriod } from './period.ts';

export function rememberedSpendPeriod(storage: SafeStorage = safeLocalStorage): SpendPeriod | null {
  const value = storage.get(STORAGE_KEYS.spendPeriod);
  return isSpendPeriod(value) ? value : null;
}

export function rememberSpendPeriod(period: SpendPeriod, storage: SafeStorage = safeLocalStorage): void {
  storage.set(STORAGE_KEYS.spendPeriod, period);
}
