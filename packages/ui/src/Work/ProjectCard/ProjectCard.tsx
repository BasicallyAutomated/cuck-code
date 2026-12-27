/**
 * ProjectCard — a project at a glance (ProjectCardProps): an ItemCard whose title links to the project, its key
 * above the name, worded badges, the description, a progress bar, the facts and its people at the head's end.
 */
import type { ProjectCardProps } from '../../types.ts';
import { AvatarGroup } from '../../AvatarGroup/AvatarGroup.tsx';
import { Badge } from '../../Badge/Badge.tsx';
import { ItemCard } from '../../ItemCard/ItemCard.tsx';
import { Link } from '../../Link/Link.tsx';
import { ProgressBar } from '../../ProgressBar/ProgressBar.tsx';

export function ProjectCard({
  to,
  name,
  itemKey,
  description,
  badges = [],
  meta = [],
  progress,
  people,
  as = 'div',
  headingLevel = 2,
}: ProjectCardProps) {
  return (
    <ItemCard
      as={as}
      title={<Link to={to}>{name}</Link>}
      headingLevel={headingLevel}
      {...(itemKey === undefined ? {} : { eyebrow: itemKey })}
      {...(badges.length === 0
        ? {}
        : {
            badges: badges.map((badge) => (
              <Badge key={badge.id} {...(badge.tone === undefined ? {} : { tone: badge.tone })}>
                {badge.label}
              </Badge>
            )),
          })}
      {...(description === undefined || description === '' ? {} : { description })}
      {...(meta.length === 0 ? {} : { meta })}
      {...(people === undefined
        ? {}
        : { trailing: <AvatarGroup people={people.people} label={people.label} size="sm" max={4} /> })}
    >
      {progress === undefined ? null : (
        <ProgressBar
          label={progress.label}
          value={progress.value}
          max={progress.max}
          size="sm"
          {...(progress.valueText === undefined ? {} : { valueText: progress.valueText })}
        />
      )}
    </ItemCard>
  );
}
