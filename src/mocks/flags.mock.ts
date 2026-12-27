/**
 * Stub data for remote feature flags (GET /v1/flags). ALL flag mock data lives here. The populated answer is every
 * flag's default from config/flags.ts (the mock app looks the same with or without flags.remote); `empty` is a
 * server that knows no flag (the app keeps every default).
 */
import { FLAGS } from '../../config/flags.ts';
import type { FlagValues } from '../api/contract/index.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

const DEFAULTS: Readonly<Record<string, boolean>> = Object.fromEntries(
  Object.entries(FLAGS).map(([name, definition]) => [name, definition.default]),
);

export function createFlagsMocks() {
  return {
    getFlags: {
      populated: { flags: DEFAULTS, subject: { userId: 'user-001', workspaceId: null } },
      empty: { flags: {}, subject: { userId: null, workspaceId: null } },
      error: apiError('unavailable', 'Flag service unavailable.', 'mock-req-get-flags', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<FlagValues>,
    // @gen:mock-variants
  };
}
