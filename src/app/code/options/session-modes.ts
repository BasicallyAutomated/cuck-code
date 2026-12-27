/** The session modes every chat offers, lowest to highest: all five; the server enforces the ceiling. */
import type { PermissionMode } from '../../../api/contract/index.ts';

export const SESSION_MODES: readonly PermissionMode[] = ['plan', 'ask', 'acceptEdits', 'auto', 'bypass'];
