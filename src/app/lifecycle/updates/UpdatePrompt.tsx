/**
 * The desktop app's update prompt (CAPABILITIES.lifecycle.autoUpdate; mounted once by the shell's services): checks
 * at start and every few hours, downloads a newer release in the background, then shows a toast "Version 2.5.0 is
 * ready · Restart". It never interrupts: the app keeps running until the user restarts (from the toast or from
 * Settings › Updates). Nothing where the platform has no updates (the web, mobile).
 */
import { useEffect } from 'react';
import { t } from '../../../copy/index.ts';
import { useToast } from '@cuckcode/ui';
import { UPDATE_CHECK_INTERVAL_MS } from './update-controller.ts';
import { useUpdateController } from './use-updates.ts';

export function UpdatePrompt({ intervalMs = UPDATE_CHECK_INTERVAL_MS }: { readonly intervalMs?: number }) {
  const controller = useUpdateController();
  const toast = useToast();

  useEffect(() => {
    if (controller === null) return undefined;
    let announced: string | null = null;
    const unsubscribe = controller.subscribe(() => {
      const state = controller.state();
      if (state.kind !== 'ready' || announced === state.version) return;
      announced = state.version;
      toast.show({
        title: t('lifecycle.update.ready', { version: state.version }),
        action: {
          label: t('lifecycle.update.restart'),
          onClick: () => {
            void controller.restart();
          },
        },
      });
    });
    void controller.check();
    const timer = setInterval(() => {
      void controller.check();
    }, intervalMs);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [controller, toast, intervalMs]);

  return null;
}
