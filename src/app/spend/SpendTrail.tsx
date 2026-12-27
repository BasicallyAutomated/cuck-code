/**
 * Where the view is in the drill-down: All spending › a project › one of its sessions (Breadcrumbs, each step a
 * link to that level with the other filters kept), then the other filters (a system, a model, an account) as
 * chips that remove themselves.
 */
import { Breadcrumbs, Chip, Inline, Stack, type BreadcrumbItem } from '@cuckcode/ui';
import { useLocation } from 'react-router';
import { useCopy } from '../../copy/index.ts';
import { systemLabel } from './labels.ts';
import { withSpendParams } from './params.ts';
import type { SpendView } from './use-spend.ts';

export interface SpendNames {
  readonly project: (id: string) => string;
  readonly session: (id: string) => string;
  readonly model: (id: string) => string;
  readonly account: (id: string) => string;
}

export function SpendTrail({ view, names }: { readonly view: SpendView; readonly names: SpendNames }) {
  const t = useCopy();
  const location = useLocation();
  const { project, session, system, model, account } = view.filters;
  const at = (changes: Parameters<typeof withSpendParams>[1]) => {
    const search = withSpendParams(new URLSearchParams(location.search), changes).toString();
    return search === '' ? location.pathname : `${location.pathname}?${search}`;
  };
  const items: BreadcrumbItem[] = [
    { id: 'all', label: t('spend.trail.all'), to: at({ project: null, session: null }) },
    ...(project === undefined ? [] : [{ id: 'project', label: names.project(project), to: at({ session: null }) }]),
    ...(session === undefined ? [] : [{ id: 'session', label: names.session(session) }]),
  ];
  const chips = [
    ...(system === undefined
      ? []
      : [{ id: 'system', label: t('spend.filters.system', { name: systemLabel(system) }), param: 'system' as const }]),
    ...(model === undefined
      ? []
      : [{ id: 'model', label: t('spend.filters.model', { name: names.model(model) }), param: 'model' as const }]),
    ...(account === undefined
      ? []
      : [
          {
            id: 'account',
            label: t('spend.filters.account', { name: names.account(account) }),
            param: 'account' as const,
          },
        ]),
  ];
  return (
    <Stack gap="2">
      <Breadcrumbs label={t('spend.trail.label')} items={items} />
      {chips.length === 0 ? null : (
        <Inline gap="2" wrap role="group" aria-label={t('spend.filters.label')}>
          {chips.map((chip) => (
            <Chip
              key={chip.id}
              label={chip.label}
              icon="filter"
              removeLabel={t('spend.filters.remove', { name: chip.label })}
              onRemove={() => {
                view.set({ [chip.param]: null }, true);
              }}
            />
          ))}
        </Inline>
      )}
    </Stack>
  );
}
