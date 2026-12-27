/**
 * SeverityMark — a diagnostic's severity as a toned icon and a word ("Error", "Warning", "Info", "Hint"). The word
 * always reaches assistive technology; `showLabel={false}` hides it visually (a dense row), never the meaning.
 */
import { t } from '../../adapters/strings.ts';
import type { SeverityMarkProps } from '../../types.ts';
import { Icon } from '../../Icon/Icon.tsx';
import { cx } from '../../lib/cx.ts';
import hidden from '../../primitives/visually-hidden.module.css';
import { SEVERITY_ICONS } from './severity.ts';
import styles from './SeverityMark.module.css';

export function SeverityMark({ severity, showLabel = true }: SeverityMarkProps) {
  return (
    <span className={cx(styles['severity-mark'], styles[severity])} data-ui="severity-mark">
      <span className={styles['icon']}>
        <Icon name={SEVERITY_ICONS[severity]} size="sm" />
      </span>
      <span className={showLabel ? styles['label'] : hidden['visually-hidden']}>
        {t(`ui.code.tree.severity.${severity}`)}
      </span>
    </span>
  );
}
