/** The approval card's words that other parts reuse: its group's name and the countdown. */
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';

/** The name of the card's group ("Payment: Buy 20 more seats"). */
export const approvalCardName = (kind: CopyText, title: string): CopyText => t('ui.approval.cardName', { kind, title });

const pad = (value: number): string => String(value).padStart(2, '0');

/** "1 h 05 min", or "4:09" under an hour. */
export function formatRemaining(ms: number): CopyText {
  const totalSeconds = Math.ceil(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? t('ui.approval.timer.hours', { hours, minutes: pad(minutes) })
    : t('ui.approval.timer.minutes', { minutes, seconds: pad(seconds) });
}
