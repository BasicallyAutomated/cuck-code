import { Suspense, useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { ShellPage } from '../../app/shell/index.ts';
import { useCopy } from '../../copy/index.ts';
import { EmptyState, Spinner, Tabs } from '@cuckcode/ui';
import styles from './integrations.module.css';
import {
  INTEGRATIONS_VIEW_IDS,
  INTEGRATIONS_VIEW_PARAM,
  isIntegrationsViewId,
  type IntegrationsViewId,
} from './params.ts';
import { INTEGRATIONS_VIEWS } from './views.tsx';
import { useUpdateSearchParams } from '../../app/url-search.ts';

export interface IntegrationsPageProps {
  /** The views to show, in tab order (test seam; default: the switched-on views). */
  readonly views?: readonly IntegrationsViewId[];
}

/**
 * /integrations: what the person connects to the app — the directory of outside services and plugins (install after a
 * consent screen, configure, uninstall) and the installed plugins (on/off, their access, dev mode in dev builds). One
 * tab each (`?view=`, replaced rather than pushed); with both off the page says so.
 */
export function IntegrationsPage({ views = INTEGRATIONS_VIEW_IDS }: IntegrationsPageProps) {
  const t = useCopy();
  const [params] = useSearchParams();
  const setParams = useUpdateSearchParams();
  const requested = params.get(INTEGRATIONS_VIEW_PARAM);
  const first = views[0];
  const view: IntegrationsViewId | undefined = isIntegrationsViewId(requested, views) ? requested : first;
  const onViewChange = useCallback(
    (next: IntegrationsViewId) => {
      setParams(
        (current) => {
          const updated = new URLSearchParams();
          if (next !== first) updated.set(INTEGRATIONS_VIEW_PARAM, next);
          for (const [key, value] of current) if (key === 'settings') updated.set(key, value);
          return updated;
        },
        { replace: true },
      );
    },
    [setParams, first],
  );

  return (
    <ShellPage title={t('shell.routes.integrations')}>
      <div className={styles['content']}>
        {view === undefined ? (
          <EmptyState
            icon="routeIntegrations"
            title={t('integrations.none.title')}
            description={t('integrations.none.description')}
          />
        ) : (
          <Tabs<IntegrationsViewId>
            label={t('integrations.viewsLabel')}
            value={view}
            onChange={onViewChange}
            tabs={views.flatMap((id) => {
              const def = INTEGRATIONS_VIEWS[id];
              if (def === undefined) return [];
              const { Panel } = def;
              return [
                {
                  value: id,
                  label: t(def.titleKey),
                  panel: (
                    <Suspense fallback={<Spinner label={t('integrations.loadingView')} />}>
                      {id === view ? <Panel /> : null}
                    </Suspense>
                  ),
                },
              ];
            })}
          />
        )}
      </div>
    </ShellPage>
  );
}
