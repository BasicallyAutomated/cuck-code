/**
 * An owner's page as a workbench host: its modules placed `'owner'` as tabs (`?view=<module>`, replaced rather than
 * pushed; the first is the default), then — when some of its modules live elsewhere (the Lab, their own tab,
 * Settings, the admin console) — a last tab of links to them, grouped by where they live. An old `?view=` naming a
 * module that moved redirects to it (src/app/workbench/addresses.ts), carrying the module's params. With nothing
 * to show, the page's empty state.
 */
import { Navigate, useSearchParams } from 'react-router';
import type { CopyText } from '../../copy/index.ts';
import { useCopy } from '../../copy/index.ts';
import { EmptyState, Stack, Tabs, Text, WorkbenchNav, type IconName, type TabSpec } from '@cuckcode/ui';
import { SETTINGS_PARAM, type RouteId } from '../route-paths.ts';
import { useUpdateSearchParams } from '../url-search.ts';
import { modulesOn, redirectFor, shownOn, WORKBENCH_VIEW_PARAM, type WorkbenchHost } from './addresses.ts';
import { APP_WORKBENCH, elsewhereGroups } from './hosts.ts';
import type { PlacedModule } from './placement.ts';
import { WorkbenchPanel } from './WorkbenchPanel.tsx';

/** The links tab's `?view=` value (never a module id: config/workbench.ts has no `setup`). */
export const WORKBENCH_ELSEWHERE_VIEW = 'setup';

export interface WorkbenchViewsProps {
  readonly owner: RouteId;
  /** The tab list's accessible name (never the page title). */
  readonly label: CopyText;
  /** What the page says with nothing to show. */
  readonly empty: { readonly icon: IconName; readonly title: CopyText; readonly description: CopyText };
  /** Test seam: the placed modules (default: this build's). */
  readonly workbench?: readonly PlacedModule[];
}

export function WorkbenchViews({ owner, label, empty, workbench = APP_WORKBENCH }: WorkbenchViewsProps) {
  const t = useCopy();
  const [params] = useSearchParams();
  const setParams = useUpdateSearchParams();
  const host: WorkbenchHost = { kind: 'owner', owner };
  const here = modulesOn(workbench, host);
  const elsewhere = workbench.filter((placed) => placed.owner === owner && !shownOn(placed, host));
  const values: string[] = [
    ...here.map((placed) => placed.module.id),
    ...(elsewhere.length > 0 ? [WORKBENCH_ELSEWHERE_VIEW] : []),
  ];
  const first = values[0];
  const requested = params.get(WORKBENCH_VIEW_PARAM);
  const view = requested !== null && values.includes(requested) ? requested : first;

  const onViewChange = (next: string) => {
    setParams(
      (current) => {
        const updated = new URLSearchParams();
        // Another view's overlays and "new" flag do not carry over; an open settings dialog does.
        if (next !== first) updated.set(WORKBENCH_VIEW_PARAM, next);
        for (const [key, value] of current) if (key === SETTINGS_PARAM) updated.set(key, value);
        return updated;
      },
      { replace: true },
    );
  };

  const redirect = redirectFor(workbench, host, requested, params);
  if (redirect !== null) return <Navigate to={redirect} replace />;
  if (view === undefined) return <EmptyState icon={empty.icon} title={empty.title} description={empty.description} />;

  const links = (
    <Stack gap="4">
      <Text tone="muted">{t('workbench.elsewhere.description')}</Text>
      <WorkbenchNav
        label={t('workbench.elsewhere.label')}
        groups={elsewhereGroups(elsewhere)}
        layout="list"
        headingLevel={here.length === 0 ? 2 : 3}
      />
    </Stack>
  );
  // Every module moved away: the links are the page (one tab would be no choice at all).
  if (here.length === 0) return links;
  const tabs: TabSpec<string>[] = [
    ...here.map(({ module }) => ({
      value: module.id,
      label: t(module.titleKey),
      panel: module.id === view ? <WorkbenchPanel module={module} placement="owner" /> : null,
    })),
    ...(elsewhere.length > 0
      ? [{ value: WORKBENCH_ELSEWHERE_VIEW, label: t('workbench.elsewhere.title'), panel: links }]
      : []),
  ];
  return <Tabs<string> label={label} value={view} onChange={onViewChange} tabs={tabs} />;
}
