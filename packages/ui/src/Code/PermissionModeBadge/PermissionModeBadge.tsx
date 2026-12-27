/**
 * PermissionModeBadge — a coding session's permission mode as a soft pill: an icon toned by how much the mode lets
 * the agent do without asking, and the mode in words (the words carry it; the tone only echoes it). Bypass is the
 * danger tone, Accept edits and Auto (the reviewer watches) the warning tone, Ask the accent and Plan only neutral.
 */
import { t } from '../../adapters/strings.ts';
import type { PermissionMode } from '../../contract/app-contract.generated.ts';
import type { IconName, PermissionModeBadgeProps, Tone } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import styles from './PermissionModeBadge.module.css';

/** Each mode's glyph and tone. */
const LOOK: Readonly<Record<PermissionMode, { readonly icon: IconName; readonly tone: Tone }>> = {
  ask: { icon: 'permissionAsk', tone: 'accent' },
  acceptEdits: { icon: 'edit', tone: 'warning' },
  plan: { icon: 'plan', tone: 'neutral' },
  auto: { icon: 'review', tone: 'warning' },
  bypass: { icon: 'warning', tone: 'danger' },
};

export function PermissionModeBadge({ mode }: PermissionModeBadgeProps) {
  const look = LOOK[mode];
  return (
    <span
      className={cx(styles['permission-mode-badge'], styles[look.tone])}
      data-ui="permission-mode-badge"
      data-mode={mode}
    >
      <span className={styles['icon']}>
        <Icon name={look.icon} size="sm" />
      </span>
      <span className={styles['label']}>{t(`ui.code.chrome.mode.${mode}`)}</span>
    </span>
  );
}
