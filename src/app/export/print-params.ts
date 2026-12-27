/**
 * The print view's URL contract (`/print/:kind/:id?include=…`, built by `paths.print`) and its render keys: what
 * src/app/export/PrintView.tsx reads, kept apart so tests and the router can use it without the view.
 */
import type { PrintKind } from '../route-paths.ts';
import { availableOptions, defaultOptions, type ConversationOption, type ConversationOptions } from './formats.ts';

/** The route params (`/print/:kind/:id`; src/app/export/routes.ts). */
export const PRINT_KIND_PARAM = 'kind';
export const PRINT_ID_PARAM = 'id';

export const isPrintKind = (value: string | undefined): value is PrintKind =>
  value === 'conversation' || value === 'document';

/** The `include` param as options: only options the chat offers; an absent param means the dialog's defaults. */
export function includeOptions(param: string | null): ConversationOptions {
  if (param === null) return defaultOptions();
  const wanted = new Set(param.split(','));
  const offered = new Set<ConversationOption>(availableOptions());
  const out = { ...defaultOptions() };
  for (const id of Object.keys(out) as ConversationOption[]) out[id] = offered.has(id) && wanted.has(id);
  return out;
}

/** Render-cache keys of the print view's markdown (one eviction scope per printed thing). */
const KEY_PREFIX = 'print';
export const printRenderKeys = {
  scope: (kind: PrintKind, id: string): string => [KEY_PREFIX, kind, id].join(':'),
  message: (messageId: string): string => [KEY_PREFIX, 'message', messageId].join(':'),
  document: (documentId: string): string => [KEY_PREFIX, 'document', documentId].join(':'),
};
