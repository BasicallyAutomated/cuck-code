import { use } from 'react';
import { useCopy } from '../../copy/index.ts';
import { Spinner, useIntroHold } from '@cuckcode/ui';
import { useCurrentPage } from './route-handle.ts';
import { ShellStateContext } from './shell-context.ts';
import { ShellSidebar } from './ShellSidebar.tsx';
import styles from './fallback.module.css';

/**
 * Shown in the main area while the first page's lazy module loads (react-router HydrateFallback). The shell
 * around it — navigation included — is already rendered, so the first paint is never blank. A page that brings
 * a sidebar column (its route's `sidebarKey`) gets that column reserved, empty, under the same label: when the
 * page arrives and registers its own, the column is already there and the main area does not move.
 * On a start that plays the app's intro, the splash holds while it shows (the router reports idle during the first
 * load, so `ready` alone would let the splash fade before the page is there); the page then holds it in turn
 * if its own first content needs more (useIntroHold).
 */
export function PageFallback() {
  const t = useCopy();
  const page = useCurrentPage();
  const layout = use(ShellStateContext)?.layout;
  const sidebarKey = layout === 'expanded' ? page?.sidebarKey : undefined;
  useIntroHold(true);
  return (
    <div className={styles['fallback']}>
      <Spinner size="lg" label={t('shell.loadingPage')} />
      {sidebarKey === undefined ? null : <ShellSidebar label={t(sidebarKey)}>{null}</ShellSidebar>}
    </div>
  );
}
