/**
 * The model and effort picked for a coding session (`/model`, `/effort`, the options menu), kept per session on the
 * device. The server keeps them too (`CodeSession.modelId` / `effort`, so another device gets them); this device copy
 * is what a server older than those fields leaves. Leaving the session and coming back, a reload and a new view (the
 * phone's, the desk's) all read the same choice; a session nobody picked for reads as the defaults.
 */
import { STORAGE_KEYS } from '../../../../config/storage-keys.ts';
import { CODE_EFFORTS, type CodeEffort } from '../../../api/contract/index.ts';
import { readVersioned, safeLocalStorage, writeVersioned, type SafeStorage } from '../../../lib/storage.ts';
import type { ModelChoice } from './agent.ts';

const VERSION = 1;

/** No pick: the router's model and effort (or the app's default model). */
export const DEFAULT_CHOICE: ModelChoice = { modelId: null, effort: null };

const keyOf = (sessionId: string): string => `${STORAGE_KEYS.agentChoice}.${sessionId}`;

const isEffort = (value: unknown): value is CodeEffort => CODE_EFFORTS.some((effort) => effort === value);

function isChoice(value: unknown): value is ModelChoice {
  if (typeof value !== 'object' || value === null) return false;
  const { modelId, effort } = value as { readonly modelId?: unknown; readonly effort?: unknown };
  return (modelId === null || (typeof modelId === 'string' && modelId !== '')) && (effort === null || isEffort(effort));
}

/** The session's remembered choice, or the defaults. */
export function rememberedChoice(sessionId: string, storage: SafeStorage = safeLocalStorage): ModelChoice {
  return readVersioned(keyOf(sessionId), { version: VERSION, validate: isChoice, fallback: DEFAULT_CHOICE, storage });
}

/** Keeps the session's choice (the defaults are kept as no entry). */
export function rememberChoice(sessionId: string, choice: ModelChoice, storage: SafeStorage = safeLocalStorage): void {
  if (choice.modelId === null && choice.effort === null) {
    storage.remove(keyOf(sessionId));
    return;
  }
  writeVersioned(keyOf(sessionId), VERSION, { modelId: choice.modelId, effort: choice.effort }, storage);
}
