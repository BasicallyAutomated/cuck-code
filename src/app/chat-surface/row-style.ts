/**
 * How a chat's rows look (one-chat step 4, the Chat tab's row as the reference): the author's heading level (3 inside
 * a pane, 2 on a chat page), the person's Settings › Compact messages and Show timestamps, and the quiet bar (a row's
 * actions show on hover or focus; always on the latest reply, on a stopped or failed one, and on touch screens).
 */
import { useMemo } from 'react';
import type { MessageDensity } from '@cuckcode/ui';
import { useSettingsQuery } from '../server-settings.ts';

export interface ChatRowStyle {
  readonly headingLevel: 2 | 3;
  readonly density: MessageDensity;
  readonly showTimestamps: boolean;
  /** Older rows' actions wait for hover or focus. */
  readonly quietBar: boolean;
}

/** The rows' look from the person's settings (until they load: comfortable, with timestamps); one object per change. */
export function useChatRowStyle(headingLevel: 2 | 3, quietBar = true): ChatRowStyle {
  const general = useSettingsQuery().data?.general;
  const density: MessageDensity = general?.compactMessages === true ? 'compact' : 'comfortable';
  const showTimestamps = general?.showTimestamps ?? true;
  return useMemo(
    () => ({ headingLevel, density, showTimestamps, quietBar }),
    [headingLevel, density, showTimestamps, quietBar],
  );
}

/** A row glides in when it mounts this soon after its message was made: it just arrived, never on a reload or scroll. */
export const GLIDE_WINDOW_MS = 1_500;

/** Whether a row mounting now glides in (decided once, for the row's lifetime). */
export const arrivedJustNow = (createdAt: string, now = Date.now()): boolean =>
  Math.abs(now - Date.parse(createdAt)) < GLIDE_WINDOW_MS;
