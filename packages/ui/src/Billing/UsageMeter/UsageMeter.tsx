/**
 * UsageMeter — a usage figure: the label and "312 of 1,000" on one line (the level in words beside it when it warns
 * or is reached), the UsageBar, and an optional caption.
 */
import { useId } from 'react';
import { t } from '../../adapters/strings.ts';
import type { UsageMeterProps } from '../../types.ts';
import { Badge } from '../../Badge/Badge.tsx';
import { UsageBar } from '../UsageBar/UsageBar.tsx';
import { usageLevel, usageText, USAGE_WARN_AT } from '../format.ts';
import styles from './UsageMeter.module.css';

export function UsageMeter({
  label,
  used,
  limit,
  format = 'count',
  caption,
  warnAt = USAGE_WARN_AT,
  showLevel = true,
}: UsageMeterProps) {
  const captionId = useId();
  const level = showLevel ? usageLevel(used, limit, warnAt) : 'ok';
  const text = usageText(used, limit, format);
  return (
    <div className={styles['usage-meter']} data-ui="usage-meter">
      <div className={styles['head']}>
        <span className={styles['label']}>{label}</span>
        <span className={styles['value']}>
          {level === 'ok' ? null : (
            <Badge tone={level === 'reached' ? 'danger' : 'warning'}>{t(`ui.usage.level.${level}`)}</Badge>
          )}
          <span className={styles['figures']}>{text}</span>
        </span>
      </div>
      <UsageBar label={label} used={used} limit={limit} valueText={text} level={level} />
      {caption === undefined ? null : (
        <span id={captionId} className={styles['caption']}>
          {caption}
        </span>
      )}
    </div>
  );
}
