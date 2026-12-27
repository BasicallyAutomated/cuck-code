/**
 * HostedApp — a hosted app running: AppView over the app's server data (useAppData), and for a code app its sandbox
 * (./CodeApp.tsx: AppCodeFrame with the bridge over the apps API) when the build runs code apps
 * (`CAPABILITIES.apps.code`, read here: the one place apps run, for the Apps tab and the chat alike). The sandbox is
 * its own lazy chunk, which a build with the capability off never references; there a code app shows AppView's
 * "can't run here" notice, and no frame or bridge request exists. Model blocks load through the model proxy while
 * the build keeps them (`CAPABILITIES.threeD.appsBlock`, ./registry.ts).
 */
import { lazy, Suspense } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { App } from '../../api/contract/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import { AppView, Spinner } from '@cuckcode/ui';
import { APP_REGISTRY, useAppModelLoader } from './registry.ts';
import { useAppData } from './use-app-data.ts';

const CodeApp = CAPABILITIES.apps.code
  ? lazy(() => import('./CodeApp.tsx').then((module) => ({ default: module.CodeApp })))
  : null;

export interface HostedAppProps {
  readonly app: App;
  /** Names the app's region (not the page's title: two regions with one name confuse assistive technology). */
  readonly label: CopyText;
  /** The share token a link opened the app with. */
  readonly share?: string;
  readonly headingLevel?: 2 | 3;
}

export function HostedApp({ app, label, share, headingLevel = 2 }: HostedAppProps) {
  const data = useAppData(app, share);
  const loadModel = useAppModelLoader();
  const { document } = app;
  return (
    <AppView
      document={document}
      label={label}
      {...data}
      {...(loadModel === undefined ? {} : { loadModel })}
      registry={APP_REGISTRY}
      headingLevel={headingLevel}
      {...(CodeApp !== null && document.kind === 'code'
        ? {
            code: (
              <Suspense fallback={<Spinner label={t('ui.sandboxFrame.starting', { name: label })} />}>
                <CodeApp appId={app.id} document={document} title={label} />
              </Suspense>
            ),
          }
        : {})}
    />
  );
}
