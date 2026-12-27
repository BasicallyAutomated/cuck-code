/**
 * The cards of the projects home: a project's (its name, whose it is as a quiet chip (./owner-chip.ts), its mode,
 * branch, when it was last active, how many chats it has and whether any runs or needs the person, from its activity,
 * never its messages) and a folder's (its name and how many projects are in it). Each opens with its title or its Open
 * button and has a menu: a project's Move to folder…, Pin or Unpin and Delete project… (Everyone's projects: Delete
 * project… only); a folder's Rename…, Pin or Unpin and Delete folder…. The menu is the keyboard, touch and phone way to
 * everything a drag does.
 */
import type { CodeProject, CodeProjectActivity, CodeProjectGroup } from '../../../../api/contract/index.ts';
import { formatCount, pluralForm } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import {
  Chip,
  ItemCard,
  Menu,
  PermissionModeBadge,
  type MenuItemSpec,
  type MetaItem,
  type StatusSpec,
} from '@cuckcode/ui';
import type { ProjectChip } from './owner-chip.ts';

/** The later of two times (either may be absent). */
const latest = (a: string | null | undefined, b: string): string =>
  a === null || a === undefined || Date.parse(a) < Date.parse(b) ? b : a;

/** Whose a project is, as a quiet chip (./owner-chip.ts): a person's or an organisation's name is data. */
function OwnerChip({ chip }: { readonly chip: ProjectChip }) {
  const t = useCopy();
  switch (chip.kind) {
    case 'personal':
      return <Chip icon="user" label={t('code.projects.owner.personal')} />;
    case 'shared':
      return <Chip icon="share" label={t('code.projects.owner.shared')} />;
    case 'server':
      return <Chip icon="server" label={t('code.projects.owner.server')} />;
    case 'person':
      return <Chip icon="user" label={chip.name} />;
    case 'organization':
      return <Chip icon="org" label={chip.name} />;
  }
}

export function ProjectCard({
  project,
  chip = null,
  activity,
  pinned,
  deleting,
  onOpen,
  onMove,
  onTogglePin,
  onDelete,
}: {
  readonly project: CodeProject;
  /** Whose it is (./owner-chip.ts); null: no chip (not known yet). */
  readonly chip?: ProjectChip | null;
  /** Its sessions at a glance; absent while that loads, when it failed, or when it has none. */
  readonly activity: CodeProjectActivity | undefined;
  readonly pinned: boolean;
  /** Its delete is being checked or done now. */
  readonly deleting: boolean;
  readonly onOpen: () => void;
  /** Move to folder…; absent: not offered (Everyone's projects, where the person's folders do not apply). */
  readonly onMove?: () => void;
  /** Pin or Unpin; absent: not offered (Everyone's projects). */
  readonly onTogglePin?: () => void;
  readonly onDelete: () => void;
}) {
  const t = useCopy();
  const waiting = activity?.waiting ?? 0;
  const running = activity?.running ?? 0;
  // "Needs you" is said before "running": a session that waits on the person is the one to open first.
  const status: StatusSpec | undefined =
    waiting > 0
      ? {
          tone: 'warning',
          icon: 'warning',
          label: t(`code.projects.waiting.${pluralForm(waiting)}`, { count: formatCount(waiting) }),
        }
      : running > 0
        ? {
            tone: 'accent',
            icon: 'routeTasks',
            label: t(`code.projects.running.${pluralForm(running)}`, { count: formatCount(running) }),
          }
        : undefined;
  const sessions = activity?.sessions ?? 0;
  const meta: MetaItem[] = [
    {
      id: 'branch',
      icon: 'branch',
      label:
        project.branch === null ? t('code.projects.noBranch') : t('code.projects.branch', { branch: project.branch }),
    },
    { id: 'active', label: t('code.projects.active'), time: latest(activity?.lastActivityAt, project.updatedAt) },
    ...(sessions === 0
      ? []
      : [
          {
            id: 'sessions',
            icon: 'assistant' as const,
            label: t(`code.projects.sessions.${pluralForm(sessions)}`, { count: formatCount(sessions) }),
          },
        ]),
  ];
  const menu: MenuItemSpec[] = [];
  if (onMove !== undefined)
    menu.push({ id: 'move', label: t('code.projects.moveToFolder'), icon: 'moveTo', onSelect: onMove });
  if (onTogglePin !== undefined)
    menu.push({
      id: 'pin',
      label: t(pinned ? 'code.pinned.unpin' : 'code.pinned.pin'),
      icon: 'pin',
      onSelect: onTogglePin,
    });
  if (menu.length > 0) menu.push({ id: 'separator', separator: true });
  menu.push({
    id: 'delete',
    label: t('code.deleteProject.action'),
    icon: 'trash',
    danger: true,
    disabled: deleting,
    onSelect: onDelete,
  });
  return (
    <ItemCard
      as="div"
      // A project's name and description are the person's own text.
      title={project.name}
      icon="routeCode"
      badges={
        <>
          {chip === null ? null : <OwnerChip chip={chip} />}
          <PermissionModeBadge mode={project.permissionMode} />
        </>
      }
      {...(project.description === '' ? {} : { description: project.description })}
      {...(status === undefined ? {} : { status })}
      meta={meta}
      onOpen={onOpen}
      // Its menu at the head's end (the Menu itself, as the old rows had it: never a lazy More stand-in).
      trailing={
        <Menu label={t('code.deleteProject.rowActions', { name: project.name })} icon="more" align="end" items={menu} />
      }
      // The title opens it, and so does a plain Open button (the obvious way, and what a screen reader lists).
      actions={[{ id: 'open', label: t('code.projects.open', { name: project.name }), onSelect: onOpen }]}
      busy={deleting}
    />
  );
}

export function FolderCard({
  group,
  onOpen,
  onRename,
  onTogglePin,
  onDelete,
}: {
  readonly group: CodeProjectGroup;
  readonly onOpen: () => void;
  readonly onRename: () => void;
  readonly onTogglePin: () => void;
  readonly onDelete: () => void;
}) {
  const t = useCopy();
  const count = group.projectIds.length;
  const pinned = group.pinnedAt !== null;
  return (
    <ItemCard
      as="div"
      variant="outline"
      // A folder's name is the person's own text.
      title={group.name as CopyText}
      icon="folder"
      description={
        count === 0
          ? t('code.folders.empty')
          : t(`code.folders.count.${pluralForm(count)}`, { count: formatCount(count) })
      }
      onOpen={onOpen}
      actions={[{ id: 'open', label: t('code.folders.open', { name: group.name }), onSelect: onOpen }]}
      trailing={
        <Menu
          label={t('code.folders.actions', { name: group.name })}
          icon="more"
          align="end"
          items={[
            { id: 'rename', label: t('code.folders.rename'), icon: 'edit', onSelect: onRename },
            {
              id: 'pin',
              label: t(pinned ? 'code.pinned.unpin' : 'code.pinned.pin'),
              icon: 'pin',
              onSelect: onTogglePin,
            },
            { id: 'separator', separator: true },
            { id: 'delete', label: t('code.folders.delete'), icon: 'trash', danger: true, onSelect: onDelete },
          ]}
        />
      }
    />
  );
}

/** Inside a folder: the card a project is dropped on to take it out, and that leads back to every project. */
export function TopLevelCard({ onOpen }: { readonly onOpen: () => void }) {
  const t = useCopy();
  return (
    <ItemCard
      as="div"
      variant="outline"
      title={t('code.folders.outTitle')}
      icon="arrowUp"
      description={t('code.folders.outDescription')}
      onOpen={onOpen}
      openLabel={t('code.folders.all')}
    />
  );
}
