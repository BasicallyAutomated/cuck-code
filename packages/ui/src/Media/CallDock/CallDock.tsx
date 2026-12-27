/**
 * CallDock — a minimised call (props and when to use it: ../../types.ts): a floating region at the bottom end of the
 * window, above the bottom tabs and clear of the safe areas, on the raised surface. The `preview` (a mini CallTile),
 * then who and how long, then small CallControls and Expand. It never takes focus by itself.
 */
import { t } from '../../adapters/strings.ts';
import { IconButton } from '../../IconButton/IconButton.tsx';
import type { CallDockProps } from '../../types.ts';
import { CallControls } from '../CallControls/CallControls.tsx';
import styles from './CallDock.module.css';

export function CallDock({ label, title, detail, preview, controls, onExpand, expandLabel }: CallDockProps) {
  return (
    <section aria-label={label} className={styles['dock']} data-ui="call-dock">
      {preview === undefined ? null : <div className={styles['preview']}>{preview}</div>}
      <div className={styles['body']}>
        <div className={styles['who']}>
          <span className={styles['title']}>{title}</span>
          {detail === undefined ? null : <span className={styles['detail']}>{detail}</span>}
        </div>
        <div className={styles['row']}>
          <CallControls label={label} controls={controls} size="sm" />
          <IconButton
            icon="maximize"
            label={expandLabel ?? t('ui.call.expand')}
            variant="secondary"
            onClick={onExpand}
          />
        </div>
      </div>
    </section>
  );
}
