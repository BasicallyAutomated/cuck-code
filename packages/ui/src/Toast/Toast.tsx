/**
 * ToastRegion — renders the toast queue in a labelled viewport (Base UI: polite region, F6 to reach it,
 * swipe and Escape to dismiss, timers pause on hover/focus). Action and close buttons are Pressables.
 * Rendered once by UiProvider. The stack clears the safe area and, while the library's bottom tabs are on
 * screen, the tab bar (Toast.module.css). A toast with `countdownUntil` ticks its seconds and closes at the deadline.
 */
import { Toast } from '@base-ui/react/toast';
import { useEffect, useState } from 'react';
import { t } from '../adapters/strings.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import { cx } from '../lib/cx.ts';
import motion from '../primitives/popup-motion.module.css';
import { Pressable } from '../primitives/Pressable.tsx';
import { formatCount } from '../lib/count.ts';
import { closeToast, type ToastData } from './manager.ts';
import styles from './Toast.module.css';

export function ToastRegion() {
  const { toasts } = Toast.useToastManager<ToastData>();
  return (
    <Toast.Portal>
      <Toast.Viewport aria-label={t('ui.toast.region')} className={styles['viewport']} data-ui="toast-region">
        {toasts.map((toast) => (
          <Toast.Root
            key={toast.id}
            toast={toast}
            className={cx(styles['toast'], styles[toast.data?.tone ?? 'neutral'], motion['exit'])}
          >
            <Toast.Content className={styles['content']}>
              <Toast.Title className={styles['title']} />
              <Toast.Description className={styles['description']} />
              {toast.data?.countdownUntil === undefined ? null : (
                <ToastCountdown id={toast.id} until={toast.data.countdownUntil} />
              )}
              {toast.actionProps === undefined ? null : (
                <Toast.Action
                  render={<Pressable appearance="secondary" data-ui="toast-action" className={styles['action']} />}
                />
              )}
            </Toast.Content>
            {/* Base UI hides Close from assistive technology unless the stack is expanded, yet keeps it a tab
                stop (axe aria-hidden-focus). Our stack is never collapsed: it is always a real, named button. */}
            <Toast.Close
              aria-hidden={false}
              render={<IconButton icon="close" label={t('ui.toast.dismiss')} size="sm" tooltip={false} />}
            />
          </Toast.Root>
        ))}
      </Toast.Viewport>
    </Toast.Portal>
  );
}

/**
 * The seconds left to a toast's deadline, for sight only (the description says the window once: a ticking live
 * region would talk every second). Closes the toast when it runs out.
 */
function ToastCountdown({ id, until }: { readonly id: string; readonly until: number }) {
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  useEffect(() => {
    if (left <= 0) {
      closeToast(id);
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setNow(Date.now());
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [id, left, now]);
  return (
    <span className={styles['countdown']} aria-hidden="true" data-ui="toast-countdown">
      {t('ui.toast.countdown', { seconds: formatCount(left) })}
    </span>
  );
}
