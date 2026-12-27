/**
 * /lab/<module>: the Lab — the AI workbench. It hosts every module config/workbench.ts places in it, whichever
 * feature contributes it (src/app/workbench), and owns none of their content.
 *
 * Layouts (from the shell):
 *  - expanded and medium: the sections (WorkbenchNav, grouped: Build, Knowledge, Models…) in the shell's sidebar
 *    column (a drawer on medium), the current module (its name, one line about it, its panel) as the page; `/lab`
 *    opens on the first;
 *  - compact: `/lab` is the section list (each with its one-line description); `/lab/<module>` is that module, with a
 *    back control to the list.
 *
 * Addresses: an old `/lab?view=investigate` (or any `?view=` naming a module) redirects to where that module lives
 * now, and so does `/lab/<module>` for a module placed elsewhere; an unknown section goes to `/lab`. Capability
 * `workbench.access` makes the page ask the `lab.access` permission first (src/app/workbench/access.ts).
 */
import { useEffect, useRef } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router';
import { paths } from '../../app/route-paths.ts';
import { ShellPage, ShellSidebar, toApiErrorBody, useShellLayout } from '../../app/shell/index.ts';
import { useWorkbenchAccess } from '../../app/workbench/access.ts';
import {
  findRequested,
  modulesOn,
  moduleAddress,
  redirectFor,
  WORKBENCH_VIEW_PARAM,
  type WorkbenchHost,
} from '../../app/workbench/addresses.ts';
import { inLabOrder } from '../../app/workbench/groups.ts';
import { APP_WORKBENCH, labNavGroups } from '../../app/workbench/hosts.ts';
import type { PlacedModule } from '../../app/workbench/placement.ts';
import { WorkbenchPanel } from '../../app/workbench/WorkbenchPanel.tsx';
import { useCopy } from '../../copy/index.ts';
import { EmptyState, ErrorState, Heading, Spinner, Stack, Text, WorkbenchNav } from '@cuckcode/ui';
import styles from './lab.module.css';

const LAB: WorkbenchHost = { kind: 'lab' };

export interface LabPageProps {
  /** Test seam: the placed modules (default: this build's). */
  readonly workbench?: readonly PlacedModule[];
}

export function LabPage({ workbench = APP_WORKBENCH }: LabPageProps) {
  const t = useCopy();
  const access = useWorkbenchAccess();
  const title = t('shell.routes.lab');
  switch (access.status) {
    case 'allowed':
      return <LabWorkbench workbench={workbench} />;
    case 'pending':
      return (
        <ShellPage title={title}>
          <div className={styles['content']}>
            <Spinner label={t('workbench.loading')} />
          </div>
        </ShellPage>
      );
    case 'error':
      return (
        <ShellPage title={title}>
          <div className={styles['content']}>
            <ErrorState title={t('lab.accessErrorTitle')} error={toApiErrorBody(access.error)} onRetry={access.retry} />
          </div>
        </ShellPage>
      );
    case 'denied':
      return (
        <ShellPage title={title}>
          <div className={styles['content']}>
            <EmptyState icon="routeLab" title={t('lab.denied.title')} description={t('lab.denied.description')} />
          </div>
        </ShellPage>
      );
  }
}

function LabWorkbench({ workbench }: { readonly workbench: readonly PlacedModule[] }) {
  const t = useCopy();
  const { layout, sidebarOpen, closeSidebar } = useShellLayout();
  const { module: segment } = useParams<{ module?: string }>();
  const [params] = useSearchParams();
  // Medium: the sections are a modal drawer over the page, so choosing one closes it (the section it opened is
  // behind it). Only a change of section closes it, never opening it on the same one.
  const shownSegment = useRef(segment);
  useEffect(() => {
    if (shownSegment.current === segment) return;
    shownSegment.current = segment;
    if (layout !== 'expanded' && sidebarOpen) closeSidebar();
  }, [segment, layout, sidebarOpen, closeSidebar]);
  const modules = inLabOrder(modulesOn(workbench, LAB));

  // An old `?view=` (the Lab's tabs, before modules): wherever that module lives now, its own params kept.
  const legacy = params.get(WORKBENCH_VIEW_PARAM);
  if (legacy !== null) {
    const placed = findRequested(workbench, LAB, legacy);
    const rest = new URLSearchParams(params);
    rest.delete(WORKBENCH_VIEW_PARAM);
    return <Navigate to={placed === undefined ? paths.route('lab') : moduleAddress(placed, rest)} replace />;
  }
  const moved = redirectFor(workbench, LAB, segment, params);
  if (moved !== null) return <Navigate to={moved} replace />;
  const named = segment === undefined ? undefined : modules.find((placed) => placed.module.id === segment);
  if (segment !== undefined && named === undefined) return <Navigate to={paths.route('lab')} replace />;

  if (modules.length === 0) {
    return (
      <ShellPage title={t('shell.routes.lab')}>
        <div className={styles['content']}>
          <EmptyState icon="routeLab" title={t('lab.none.title')} description={t('lab.none.description')} />
        </div>
      </ShellPage>
    );
  }

  // Compact: the section list is the page until a section is picked.
  if (layout === 'compact' && named === undefined) {
    return (
      <ShellPage title={t('shell.routes.lab')}>
        <div className={styles['content']}>
          <WorkbenchNav label={t('lab.navLabel')} groups={labNavGroups(modules, true)} layout="list" />
        </div>
      </ShellPage>
    );
  }

  const current = named ?? modules[0];
  if (current === undefined) return null;
  return (
    <>
      {layout === 'compact' ? null : (
        <ShellSidebar label={t('lab.navLabel')}>
          <div className={styles['nav']}>
            <WorkbenchNav label={t('lab.navLabel')} groups={labNavGroups(modules)} currentId={current.module.id} />
          </div>
        </ShellSidebar>
      )}
      <ShellPage title={t('shell.routes.lab')} back={{ to: paths.route('lab'), label: t('lab.back') }}>
        <div className={styles['content']}>
          <Stack gap="6">
            <Stack gap="1">
              <Heading level={2} size="lg">
                {t(current.module.titleKey)}
              </Heading>
              <Text size="sm" tone="muted">
                {t(current.module.descriptionKey)}
              </Text>
            </Stack>
            <WorkbenchPanel key={current.module.id} module={current.module} placement="lab" />
          </Stack>
        </div>
      </ShellPage>
    </>
  );
}
