import { useEffect } from 'react';
import { t } from '../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { onShellUpdate, pendingShellUpdate } from './shell-cache.ts';

/**
 * The offline shell's update prompt (mounted once by the shell's services): when a new version has installed and
 * waits, a toast "A new version is ready · Reload". It never interrupts: the current version keeps running until
 * the user chooses Reload, which hands control to the new one and reloads into it.
 */
export function ShellUpdatePrompt() {
  const toast = useToast();
  useEffect(() => {
    const show = (apply: () => void): void => {
      toast.show({ title: t('shell.update.ready'), action: { label: t('shell.update.reload'), onClick: apply } });
    };
    const waiting = pendingShellUpdate();
    if (waiting !== null) show(waiting);
    return onShellUpdate(show);
  }, [toast]);
  return null;
}
