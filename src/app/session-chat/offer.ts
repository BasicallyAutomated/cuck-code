/** The app's one chat surface (./types.ts), or null when no enabled feature offers one. */
import { APP_FEATURES } from '../features/registry.ts';
import type { FeatureSessionChat } from './types.ts';

export const SESSION_CHAT: FeatureSessionChat | null = APP_FEATURES.sessionChat;
