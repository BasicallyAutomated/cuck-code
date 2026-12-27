/**
 * CoverSurface — a modal that covers the window (props and when to use it: ../types.ts). Base UI Dialog: focus moves
 * in and is trapped, Escape and Close call `onOpenChange(false)`, focus returns to the opener. Header: the title
 * (h2-level dialog title), a `detail` line, `headerActions`, then Close (last in DOM order, drawn at the top end).
 * The body fills the rest and scrolls inside itself; the footer stays at the bottom. Safe-area aware.
 */
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { t } from '../adapters/strings.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import motion from '../primitives/popup-motion.module.css';
import hidden from '../primitives/visually-hidden.module.css';
import type { CoverSurfaceProps } from '../types.ts';
import styles from './CoverSurface.module.css';

export function CoverSurface({
  open,
  onOpenChange,
  title,
  hideTitle = false,
  detail,
  headerActions,
  children,
  footer,
  tone = 'calm',
  closeLabel,
  initialFocus,
}: CoverSurfaceProps) {
  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Popup
          initialFocus={initialFocus ?? true}
          data-ui="cover-surface"
          data-tone={tone}
          className={cx(styles['cover'], styles[tone], motion['exit'])}
        >
          <div className={styles['header']}>
            <div className={styles['heading']}>
              <BaseDialog.Title className={cx(styles['title'], hideTitle && hidden['visually-hidden'])}>
                {title}
              </BaseDialog.Title>
              {detail === undefined ? null : <div className={styles['detail']}>{detail}</div>}
            </div>
            {headerActions === undefined ? null : <div className={styles['actions']}>{headerActions}</div>}
            <BaseDialog.Close
              render={<IconButton icon="close" label={closeLabel ?? t('ui.cover.close')} variant="ghost" />}
            />
          </div>
          <div className={styles['body']}>{children}</div>
          {footer === undefined ? null : <div className={styles['footer']}>{footer}</div>}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
