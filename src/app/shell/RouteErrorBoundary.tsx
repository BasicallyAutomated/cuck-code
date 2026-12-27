import { useEffect } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { isRouteErrorResponse, useRouteError } from 'react-router';
import type { ApiErrorBody } from '../../api/contract/index.ts';
import { useCopy } from '../../copy/index.ts';
import { Button, ErrorState, Heading, Stack, Text } from '@cuckcode/ui';
import { reportRouteError } from '../lifecycle/errors/start.ts';
import { useServices } from '../services.ts';
import { toApiErrorBody } from './async-state.ts';
import styles from './error.module.css';
import pageStyles from './page.module.css';
import { ShellPage } from './ShellPage.tsx';

const reload = (): void => {
  window.location.reload();
};

function routeErrorBody(error: unknown): ApiErrorBody {
  if (isRouteErrorResponse(error)) {
    return {
      code: error.status === 404 ? 'not_found' : 'unknown',
      message: String(error.status),
      retryable: true,
      requestId: '',
    };
  }
  return toApiErrorBody(error);
}

/** Logs the failure once per error, content-free (error class / status only, never messages or URLs). */
function useLogRouteError(error: unknown, scope: 'page' | 'app'): void {
  const { platform } = useServices();
  useEffect(() => {
    platform.log('error', 'route.error', {
      scope,
      kind: isRouteErrorResponse(error)
        ? `status-${String(error.status)}`
        : error instanceof Error
          ? error.name
          : 'unknown',
    });
    // A not-found response is a page, not a failure.
    if (CAPABILITIES.lifecycle.errorReporting && !isRouteErrorResponse(error)) reportRouteError(error, scope === 'app');
  }, [error, scope, platform]);
}

/**
 * A page failed to load or render (e.g. its lazy chunk 404s after a deploy). Rendered inside the shell, so
 * navigation keeps working; "try again" reloads, which also picks up a new deployment.
 */
export function PageErrorBoundary() {
  const error = useRouteError();
  const t = useCopy();
  useLogRouteError(error, 'page');
  return (
    <ShellPage title={t('shell.pageError.title')}>
      <div className={pageStyles['body']}>
        <ErrorState error={routeErrorBody(error)} onRetry={reload} />
      </div>
    </ShellPage>
  );
}

/**
 * Last resort: the shell itself failed. No navigation, no providers beyond the root ones — just the catalog
 * copy, tokens and a reload button (never react-router's default error page with its inline styles).
 */
export function AppErrorBoundary() {
  const error = useRouteError();
  const t = useCopy();
  useLogRouteError(error, 'app');
  return (
    <main className={styles['app']}>
      <Stack gap="4" align="start">
        <Heading level={1} tabIndex={-1}>
          {t('shell.appError.title')}
        </Heading>
        <Text tone="muted">{t('shell.appError.description')}</Text>
        <Button variant="primary" onClick={reload}>
          {t('shell.appError.reload')}
        </Button>
      </Stack>
    </main>
  );
}
