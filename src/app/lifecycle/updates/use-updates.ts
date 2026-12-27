/** React access to the app's update controller (./update-controller.ts): null where the platform has no updates. */
import { useSyncExternalStore } from 'react';
import type { UpdateStatusState } from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { updateControllerFor, type UpdateController } from './update-controller.ts';

export function useUpdateController(): UpdateController | null {
  const { platform } = useServices();
  const { updates } = platform;
  if (updates === undefined) return null;
  return updateControllerFor({
    updates,
    storage: platform.storage,
    currentVersion: __APP_VERSION__,
    log: (level, event, fields) => {
      platform.log(level, event, fields);
    },
  });
}

const subscribeNothing = (): (() => void) => () => undefined;
const UNAVAILABLE: UpdateStatusState = { kind: 'unavailable' };

/** The controller's state, re-rendering on every step. */
export function useUpdateState(controller: UpdateController | null): UpdateStatusState {
  return useSyncExternalStore(controller?.subscribe ?? subscribeNothing, controller?.state ?? (() => UNAVAILABLE));
}
