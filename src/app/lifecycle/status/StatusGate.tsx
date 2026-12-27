/**
 * The shell's service-status pieces (capability `lifecycle.statusChecks`), glue over library components only:
 *  - `StatusGate` wraps the shell: when the server's minimum version for this platform is above this build's, the
 *    library's BlockingScreen stands instead of the app ("Update required"). "Get the update" starts the desktop
 *    app's updater where it has one (`lifecycle.autoUpdate`), else opens the server's update page, reloads the web
 *    app, or opens the download page (`<brand homepage>/download`) on the desktop;
 *  - `StatusBanner` sits at the top of the main area: a Banner while the service is in maintenance or degraded,
 *    dismissible until the state changes, with the status page as its action when the server names one.
 */
import { useState, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import type { ServiceStatus } from '../../../api/contract/index.ts';
import { LOCALE, t } from '../../../copy/index.ts';
import { Banner, BlockingScreen, type BlockingScreenAction } from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { useUpdateController } from '../updates/use-updates.ts';
import { clientPlatform, downloadPageUrl, useServiceStatus } from './use-service-status.ts';

const timeFormat = new Intl.DateTimeFormat(LOCALE, { timeStyle: 'short' });

function formatUntil(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : timeFormat.format(date);
}

/**
 * What "Get the update" does without the updater: the server's update page, else reload (the web app's update is
 * the next load), else the download page on the desktop. Null on a phone without an update page (its store).
 */
function useGetUpdate(status: ServiceStatus): (() => void) | null {
  const { platform } = useServices();
  const where = clientPlatform(platform);
  if (status.updateUrl === null && where === 'web') {
    return () => {
      window.location.reload();
    };
  }
  const url = status.updateUrl ?? (where === 'desktop' ? downloadPageUrl() : null);
  if (url === null) return null;
  return () => {
    void platform.openExternal(url);
  };
}

interface UpdateRequiredProps {
  readonly status: ServiceStatus;
  readonly onRetry: () => void;
  readonly retrying: boolean;
}

function UpdateRequiredScreen({
  getUpdate,
  onRetry,
  retrying,
}: Omit<UpdateRequiredProps, 'status'> & { readonly getUpdate: Omit<BlockingScreenAction, 'label'> | null }) {
  const retry = { label: t('lifecycle.status.updateRequired.retry'), onClick: onRetry, loading: retrying };
  return (
    <BlockingScreen
      title={t('lifecycle.status.updateRequired.title')}
      description={t('lifecycle.status.updateRequired.description', { version: __APP_VERSION__ })}
      {...(getUpdate === null
        ? { action: retry }
        : {
            action: { label: t('lifecycle.status.updateRequired.action'), ...getUpdate },
            secondaryAction: retry,
          })}
    />
  );
}

function UpdateRequired({ status, ...props }: UpdateRequiredProps) {
  const getUpdate = useGetUpdate(status);
  return <UpdateRequiredScreen getUpdate={getUpdate === null ? null : { onClick: getUpdate }} {...props} />;
}

/**
 * lifecycle.autoUpdate: "Get the update" brings it in through the desktop app's updater (download, install,
 * restart), busy meanwhile; when the updater has nothing to install, or the platform has no updater, the same as
 * without it.
 */
function UpdateRequiredWithUpdater({ status, ...props }: UpdateRequiredProps) {
  const controller = useUpdateController();
  const fallback = useGetUpdate(status);
  const [updating, setUpdating] = useState(false);
  if (controller === null) {
    return <UpdateRequiredScreen getUpdate={fallback === null ? null : { onClick: fallback }} {...props} />;
  }
  const onClick = () => {
    setUpdating(true);
    void controller.updateNow().then((installing) => {
      if (installing) return;
      setUpdating(false);
      fallback?.();
    });
  };
  return <UpdateRequiredScreen getUpdate={{ onClick, loading: updating }} {...props} />;
}

export function StatusGate({ children }: { readonly children: ReactNode }) {
  const { verdict, refetch, fetching } = useServiceStatus();
  if (verdict.kind === 'update-required') {
    const Screen = CAPABILITIES.lifecycle.autoUpdate ? UpdateRequiredWithUpdater : UpdateRequired;
    return <Screen status={verdict.status} onRetry={refetch} retrying={fetching} />;
  }
  return children;
}

export function StatusBanner() {
  const { verdict } = useServiceStatus();
  const { platform } = useServices();
  const [dismissed, setDismissed] = useState<string | null>(null);
  if (verdict.kind !== 'notice') return null;
  const { state, status } = verdict;
  // A new state (or a new end time) shows again after a dismissal.
  const key = `${state}:${status.until ?? ''}`;
  if (dismissed === key) return null;
  const statusUrl = status.statusUrl;
  const action =
    statusUrl === null
      ? undefined
      : {
          label: t('lifecycle.status.details'),
          onClick: () => {
            void platform.openExternal(statusUrl);
          },
        };
  const onDismiss = () => {
    setDismissed(key);
  };
  if (state === 'maintenance') {
    const description =
      status.until === null
        ? t('lifecycle.status.maintenance.description')
        : t('lifecycle.status.maintenance.descriptionUntil', { time: formatUntil(status.until) });
    return (
      <Banner
        tone="warning"
        title={t('lifecycle.status.maintenance.title')}
        description={description}
        onDismiss={onDismiss}
        announce
        {...(action === undefined ? {} : { action })}
      />
    );
  }
  return (
    <Banner
      tone="neutral"
      title={t('lifecycle.status.degraded.title')}
      description={t('lifecycle.status.degraded.description')}
      onDismiss={onDismiss}
      {...(action === undefined ? {} : { action })}
    />
  );
}
