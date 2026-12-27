/**
 * AppCard — an app a reply made or changed (the props' JSDoc in ../../types.ts says when to use it): an inline,
 * outlined ItemCard named "Created app Habit tracker", the app icon, the title, "Created · summary", then Open
 * (described by the title) and the optional link.
 */
import { useId } from 'react';
import { t } from '@cuckcode/ui/internal/adapters/strings.ts';
import type { ActionSpec, AppCardProps } from '@cuckcode/ui/internal/types.ts';
import { ItemCard } from '@cuckcode/ui/internal/ItemCard/ItemCard.tsx';

export function AppCard({ title, action, summary, onOpen, openRef, link }: AppCardProps) {
  const titleId = useId();
  const shown = title.trim() === '' ? t('ui.appCard.untitled') : title;
  const actions: ActionSpec[] = [
    {
      id: 'open',
      label: t('ui.appCard.open'),
      onSelect: onOpen,
      describedBy: titleId,
      ...(openRef === undefined ? {} : { ref: openRef }),
    },
    ...(link === undefined ? [] : [{ id: 'link', label: link.label, to: link.to }]),
  ];
  return (
    <ItemCard
      layout="inline"
      variant="outline"
      icon="routeApps"
      label={t(`ui.appCard.label.${action}`, { title: shown })}
      title={shown}
      titleId={titleId}
      headingLevel={null}
      meta={[
        { id: 'action', label: t(`ui.appCard.action.${action}`), tone: 'default' },
        ...(summary === undefined || summary.trim() === '' ? [] : [{ id: 'summary', label: summary }]),
      ]}
      actions={actions}
    />
  );
}
