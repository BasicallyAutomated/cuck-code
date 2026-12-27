/**
 * The app open beside the conversation (capability `apps.inChat`; its own lazy chunk, which ./ChatCanvas.tsx mounts
 * in the SplitPane's side pane or in a Sheet): a SidePanel whose header is the app's title, "Open in Apps" when that
 * tab ships, and Close (the pane's; the Sheet brings its own), over the app running live (HostedApp: the same
 * runtime as the Apps tab, its data saved through the apps API). The app comes through StateView (loading, error with
 * Retry). Its title takes focus once it shows when the open asked for it.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { Id } from '../../../api/contract/index.ts';
import { appQuery, HostedApp } from '../../../app/apps/index.ts';
import { useServices } from '../../../app/services.ts';
import { toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Link, SidePanel, SidePanelHeader, StateView } from '@cuckcode/ui';
import { appsPathOf } from './context.ts';

export interface AppPanelProps {
  readonly appId: Id;
  /** `pane`: beside the conversation (it draws its own Close); `sheet`: inside the Sheet (which has one). */
  readonly presentation: 'pane' | 'sheet';
  /** Move focus to the title once the app is on screen (an open the user asked for). */
  readonly focusTitle: boolean;
  readonly onClose: () => void;
}

export function AppPanel({ appId, presentation, focusTitle, onClose }: AppPanelProps) {
  const t = useCopy();
  const { api } = useServices();
  const query = useQuery(appQuery(api, appId));
  const titleRef = useRef<HTMLHeadingElement>(null);
  const loaded = query.data !== undefined;
  useEffect(() => {
    if (focusTitle && loaded) titleRef.current?.focus();
  }, [focusTitle, loaded]);
  const app = query.data;
  const name = app === undefined ? '' : app.title.trim() === '' ? t('chat.apps.untitled') : app.title;
  const title =
    app !== undefined
      ? t('chat.apps.title', { title: name })
      : query.status === 'error'
        ? t('chat.apps.error')
        : t('chat.apps.loading');
  const appsPath = appsPathOf(appId);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
    void query.refetch();
  });
  return (
    <SidePanel
      label={t('chat.apps.panel')}
      header={
        <SidePanelHeader
          title={title}
          headingLevel={2}
          titleRef={titleRef}
          {...(appsPath === null ? {} : { actions: <Link to={appsPath}>{t('chat.apps.openInApps')}</Link> })}
          {...(presentation === 'pane' ? { onClose, closeLabel: t('chat.apps.close') } : {})}
        />
      }
    >
      <StateView state={state} label={t('chat.apps.loading')} errorTitle={t('chat.apps.error')}>
        {(loadedApp) => <HostedApp app={loadedApp} label={t('chat.apps.region', { title: name })} headingLevel={3} />}
      </StateView>
    </SidePanel>
  );
}
