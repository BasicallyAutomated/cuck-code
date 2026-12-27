/**
 * ModalSurface — the one modal implementation behind Modal (and so Dialog, ConfirmDialog, FormDialog), Sheet and a
 * Popout's phone sheet (internal to packages/ui/src). Base UI Dialog (or AlertDialog, for an `alertdialog` policy): focus
 * moves in on open and is trapped, and focus returns to the element that opened it. What may close it is the
 * dismiss policy (../Overlay/dismiss.ts): Escape, the backdrop, the Close button. With `inert`, the page behind is
 * made inert while it is open (../Overlay/inert.ts). `placement` picks where the surface sits:
 *  - `center`: a centered window (`size` applies);
 *  - `start`: full height from the inline-start edge (the shell's navigation drawer);
 *  - `end`: full height from the inline-end edge (a side sheet);
 *  - `bottom`: full width from the bottom edge, as tall as its content up to most of the screen.
 * Edge placements stack on the drawer layer, below dialogs, popovers and toasts. Every modal draws its own backdrop,
 * one opened from another too (Base UI draws none for a nested one by default): a dialog opened from a phone's sheet
 * dims the sheet under it like the page.
 *
 * The close button comes last in DOM order (shown at the top-end corner): initial focus lands on the first
 * item of the content, not on Close.
 */
import { AlertDialog as BaseAlertDialog } from '@base-ui/react/alert-dialog';
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import { useRef, type ReactNode, type RefObject } from 'react';
import { t } from '../adapters/strings.ts';
import type { CopyText } from '../strings/copy-text.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import { MODAL_DISMISS, modalAllowsClose, type ModalDismissPolicy } from '../Overlay/dismiss.ts';
import { useInertBackground } from '../Overlay/inert.ts';
import motion from '../primitives/popup-motion.module.css';
import hidden from '../primitives/visually-hidden.module.css';
import styles from './Dialog.module.css';

export type ModalPlacement = 'center' | 'start' | 'end' | 'bottom';

export interface ModalSurfaceProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Copy, or data (a Popout's title shown in its phone sheet). */
  readonly title: CopyText | ReactNode;
  readonly hideTitle?: boolean | undefined;
  readonly description?: CopyText | undefined;
  readonly children?: ReactNode;
  readonly footer?: ReactNode;
  readonly size?: 'sm' | 'md' | 'lg' | 'wide' | 'full' | undefined;
  readonly placement: ModalPlacement;
  readonly initialFocus?: RefObject<HTMLElement | null> | undefined;
  /** What may close it (default `any`: Escape, the backdrop, Close). An `alertdialog` role uses AlertDialog. */
  readonly dismiss?: ModalDismissPolicy | undefined;
  /** Makes the page behind inert while it is open (Modal: every centred modal). */
  readonly inert?: boolean | undefined;
  /**
   * `false`: a non-modal surface (edge placements only): no backdrop, the page behind stays visible and usable,
   * and only Escape or Close dismisses it (a click or focus outside does not).
   */
  readonly modal?: boolean | undefined;
  readonly 'data-ui': string;
}

/** The stylesheet's class for each placement (the edge classes predate Sheet: `drawer` and `sheet`). */
const PLACEMENT_CLASS: Readonly<Record<ModalPlacement, string>> = {
  center: 'center',
  start: 'drawer',
  end: 'end',
  bottom: 'sheet',
};

export function ModalSurface({
  open,
  onOpenChange,
  title,
  hideTitle = false,
  description,
  children,
  footer,
  size = 'md',
  placement,
  initialFocus,
  dismiss = MODAL_DISMISS.any,
  inert = false,
  modal = true,
  'data-ui': ui,
}: ModalSurfaceProps) {
  const alert = dismiss.role === 'alertdialog';
  const Root = alert ? BaseAlertDialog.Root : BaseDialog.Root;
  const centered = placement === 'center';
  const popupRef = useRef<HTMLDivElement>(null);
  useInertBackground(open && inert && (modal || alert), popupRef);
  return (
    <Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && !modalAllowsClose(details.reason, dismiss)) {
          details.cancel();
          return;
        }
        onOpenChange(next);
      }}
      // An alert dialog never closes on the backdrop; a non-modal surface has none; a policy may refuse it.
      {...(alert
        ? {}
        : {
            ...(modal ? {} : { modal: false }),
            ...(!modal || !dismiss.backdrop ? { disablePointerDismissal: true } : {}),
          })}
    >
      <BaseDialog.Portal>
        {modal || alert ? (
          <BaseDialog.Backdrop
            forceRender
            className={cx(styles['backdrop'], !centered && styles['drawer-backdrop'], motion['exit'])}
          />
        ) : null}
        <BaseDialog.Popup
          ref={popupRef}
          initialFocus={initialFocus ?? true}
          data-ui={ui}
          className={cx(
            styles['popup'],
            styles[PLACEMENT_CLASS[placement]],
            centered && styles[size],
            centered && motion['scale'],
            motion['exit'],
          )}
        >
          <div className={cx(styles['header'], !dismiss.closeButton && styles['header-alert'])}>
            <BaseDialog.Title className={cx(styles['title'], hideTitle && hidden['visually-hidden'])}>
              {title}
            </BaseDialog.Title>
            {description !== undefined ? (
              <BaseDialog.Description className={styles['description']}>{description}</BaseDialog.Description>
            ) : null}
          </div>
          {children !== undefined ? <div className={styles['body']}>{children}</div> : null}
          {footer !== undefined ? <div className={styles['footer']}>{footer}</div> : null}
          {!dismiss.closeButton ? null : (
            <div className={styles['close']}>
              <BaseDialog.Close render={<IconButton icon="close" label={t('ui.dialog.close')} tooltip={false} />} />
            </div>
          )}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </Root>
  );
}
