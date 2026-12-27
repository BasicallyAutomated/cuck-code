/**
 * Flag values on the device: the server's last answer (remembered for an offline start, `app.v1.flags`) and, in
 * dev and e2e builds only, local overrides from the Lab's Platform view (`app.v1.flag-overrides`).
 *
 * Resolution, first that has a value: override (dev surfaces) → the server's answer → the remembered answer →
 * the default in config/flags.ts.
 */
import { FLAGS, type FlagName } from '../../../config/flags.ts';
import { STORAGE_KEYS } from '../../../config/storage-keys.ts';
import { readVersioned, writeVersioned } from '../../lib/storage.ts';

type Values = Readonly<Partial<Record<FlagName, boolean>>>;

const VERSION = 1;

const isFlagName = (name: string): name is FlagName => Object.hasOwn(FLAGS, name);

/** Only known names with boolean values (a server's or an older app's extras are dropped). */
export function knownValues(input: unknown): Values {
  if (typeof input !== 'object' || input === null) return {};
  const out: Partial<Record<FlagName, boolean>> = {};
  for (const [name, value] of Object.entries(input as Record<string, unknown>)) {
    if (isFlagName(name) && typeof value === 'boolean') out[name] = value;
  }
  return out;
}

const readValues = (key: string): Values =>
  readVersioned(key, {
    version: VERSION,
    fallback: {},
    validate: (data): data is Values => typeof data === 'object' && data !== null,
  });

export function readRememberedFlags(): Values {
  return knownValues(readValues(STORAGE_KEYS.flags));
}

export function rememberFlags(values: Values): void {
  writeVersioned(STORAGE_KEYS.flags, VERSION, values);
}

// ── dev overrides ───────────────────────────────────────────────────────────────────────────────────────────

const listeners = new Set<() => void>();
let overrides: Values | null = null;

/** Production builds have no overrides: one frozen value, so useSyncExternalStore sees a stable snapshot. */
const NO_OVERRIDES: Values = Object.freeze({});

export function readOverrides(): Values {
  if (!__DEV_SURFACES__) return NO_OVERRIDES;
  overrides ??= knownValues(readValues(STORAGE_KEYS.flagOverrides));
  return overrides;
}

/** Dev and e2e builds: sets (or with `null` clears) a flag's override. A no-op in production builds. */
export function setFlagOverride(name: FlagName, value: boolean | null): void {
  if (!__DEV_SURFACES__) return;
  const others = Object.entries(readOverrides()).filter(([key]) => key !== name);
  const next = knownValues(Object.fromEntries(value === null ? others : [...others, [name, value]]));
  overrides = next;
  writeVersioned(STORAGE_KEYS.flagOverrides, VERSION, next);
  for (const listener of listeners) listener();
}

export function clearFlagOverrides(): void {
  if (!__DEV_SURFACES__) return;
  overrides = {};
  writeVersioned(STORAGE_KEYS.flagOverrides, VERSION, {});
  for (const listener of listeners) listener();
}

export function subscribeOverrides(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Tests: forget the cached overrides (the next read goes to storage). */
export function resetFlagStoreForTests(): void {
  overrides = null;
}

export function resolveFlag(
  name: FlagName,
  sources: { readonly remote?: Values; readonly remembered?: Values; readonly overrides?: Values },
): boolean {
  return sources.overrides?.[name] ?? sources.remote?.[name] ?? sources.remembered?.[name] ?? FLAGS[name].default;
}
