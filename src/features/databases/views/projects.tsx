/**
 * The projects a database or a deployment is linked to: their names (the person's code projects, the Code tab's shared
 * list in src/app/code/projects.ts) and the chips that show them.
 */
import type { Id } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import { Chip, Text } from '@cuckcode/ui';
import styles from '../databases.module.css';

export interface ProjectChipsProps {
  readonly projectIds: readonly Id[];
  readonly names: ReadonlyMap<Id, string>;
}

export function ProjectChips({ projectIds, names }: ProjectChipsProps) {
  const t = useCopy();
  if (projectIds.length === 0) {
    return (
      <Text size="sm" tone="subtle">
        {t('databases.noProjects')}
      </Text>
    );
  }
  return (
    <ul className={styles['chips']} aria-label={t('databases.projectsLabel')}>
      {projectIds.map((id) => (
        <li key={id}>
          <Chip label={names.get(id) ?? t('databases.unknownProject')} icon="routeCode" />
        </li>
      ))}
    </ul>
  );
}
