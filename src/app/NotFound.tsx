import { CAPABILITIES } from '../../config/capabilities.ts';
import { useCopy, type PlainCopyKey } from '../copy/index.ts';
import { EmptyState, Link } from '@cuckcode/ui';
import type { FeatureNavNotShown } from './features/manifest.ts';
import { APP_FEATURES } from './features/registry.ts';
import { paths } from './routes.ts';
import { ShellPage } from './shell/index.ts';
import styles from './shell/page.module.css';

/** Catch-all page: any URL no route matches. Rendered inside the shell, so navigation stays available. */
export function NotFound() {
  const t = useCopy();
  const home = APP_FEATURES.defaultRoute;
  return (
    <ShellPage title={t('shell.notFound.title')}>
      <div className={styles['body']}>
        <EmptyState
          illustration="noResults"
          // A brand moment (capability `mascot.moments`): the watcher looks around for the page.
          watcher={CAPABILITIES.mascot.moments}
          title={t('shell.notFound.heading')}
          description={t('shell.notFound.description')}
          action={<Link to={paths.route(home.id)}>{t('shell.notFound.action', { page: t(home.titleKey) })}</Link>}
        />
      </div>
    </ShellPage>
  );
}

/**
 * A page someone was offered and is not any more (a feature's `nav.notShown`: the Machines page for someone whose
 * last machine was unassigned), instead of the not-found page: under the page's own title, what changed and a link to
 * another tab (the default one where that tab is not enabled). The shell's PageGate shows it.
 */
export function NotShown({
  titleKey,
  notShown,
}: {
  readonly titleKey: PlainCopyKey;
  readonly notShown: FeatureNavNotShown;
}) {
  const t = useCopy();
  const to = APP_FEATURES.routes.find((route) => route.id === notShown.back) ?? APP_FEATURES.defaultRoute;
  return (
    <ShellPage title={t(titleKey)}>
      <div className={styles['body']}>
        <EmptyState
          icon={notShown.icon}
          title={t(notShown.headingKey)}
          description={t(notShown.descriptionKey)}
          action={<Link to={paths.route(to.id)}>{t('shell.notFound.action', { page: t(to.titleKey) })}</Link>}
        />
      </div>
    </ShellPage>
  );
}
