/**
 * The projects on the Code tab's home as cards (2026-11-29), in the library's FolderGrid:
 *  - at the top level: the person's folders first, then every project in no folder; a project dragged (mouse or pen)
 *    onto a folder goes in it;
 *  - inside a folder (`?folder=<id>`): where you are, the folder's name and menu, an "All projects" card a project is
 *    dragged onto to take it out, then the folder's projects;
 *  - every card's menu does the same without a drag (Move to folder…, also making a new folder), for the keyboard,
 *    touch and phones, and pins or unpins it; a folder's renames, pins and deletes it (its projects go back to the top
 *    level, and no project is deleted);
 *  - each card says whose the project is (a quiet chip, ./owner-chip.ts: Personal, the organisation's name, Shared
 *    with you).
 * Folders are the person's own (src/api/contract/code-home.ts). The folders and the cards' activity load beside the
 * projects. The cards wait for the folders (so nothing jumps aside under a press), but not for the activity; if the
 * folders fail, the cards still show (and the failure says so, with Try again).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import type { CodeProject, CodeProjectGroup } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import {
  Breadcrumbs,
  Button,
  Callout,
  EmptyState,
  FolderGrid,
  Heading,
  Inline,
  Menu,
  Stack,
  useConfirm,
  useToast,
} from '@cuckcode/ui';
import { FolderNameDialog, MoveToFolderDialog } from './FolderDialogs.tsx';
import { FolderCard, ProjectCard, TopLevelCard } from './HomeCards.tsx';
import { layoutOf, TOP_LEVEL_TARGET } from './layout.ts';
import { projectChipOf } from './owner-chip.ts';
import { allProjectsPath, folderPath, projectPath } from './paths.ts';
import { pinsQuery, projectActivityQuery } from './queries.ts';
import { useProjectGroups } from './use-project-groups.ts';
import { useChipViewer } from './use-viewer.ts';

type Dialog =
  | { readonly kind: 'create' }
  | { readonly kind: 'rename'; readonly group: CodeProjectGroup }
  | { readonly kind: 'move'; readonly project: CodeProject };

interface ProjectItem {
  readonly id: string;
  readonly label: CopyText;
  readonly project: CodeProject;
}
interface FolderTarget {
  readonly id: string;
  readonly label: CopyText;
  readonly group: CodeProjectGroup | null;
}

export function ProjectsHome({
  projects,
  folderId,
  deletingId,
  onDeleteProject,
}: {
  /** The projects, newest first. */
  readonly projects: readonly CodeProject[];
  /** The open folder (`?folder=`), or null: the top level. */
  readonly folderId: string | null;
  readonly deletingId: string | null;
  readonly onDeleteProject: (project: CodeProject) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const home = useProjectGroups();
  const activity = useQuery(projectActivityQuery(api));
  const pins = useQuery(pinsQuery(api));
  const viewer = useChipViewer();
  const [dialog, setDialog] = useState<Dialog | null>(null);

  const groups = home.groups.data?.groups ?? [];
  const layout = layoutOf(projects, groups);
  const byId = new Map(groups.map((group) => [group.id, group]));
  const activityOf = new Map((activity.data?.projects ?? []).map((one) => [one.projectId, one]));
  const pinnedProjects = new Set(
    (pins.data?.pins ?? []).flatMap((pin) => (pin.kind === 'project' ? [pin.project.id] : [])),
  );
  const folderOfProject = (projectId: string): CodeProjectGroup | null =>
    byId.get(layout.folderOf.get(projectId) ?? '') ?? null;

  const moveProject = (project: CodeProject, to: CodeProjectGroup | null): void => {
    home.move({ projectId: project.id, projectName: project.name, to, from: folderOfProject(project.id) });
  };
  const deleteFolder = async (group: CodeProjectGroup): Promise<void> => {
    const ok = await confirm({
      title: t('code.folders.deleteDialog.title', { name: group.name }),
      description:
        group.projectIds.length === 0
          ? t('code.folders.deleteDialog.descriptionEmpty')
          : t('code.folders.deleteDialog.description'),
      confirmLabel: t('code.folders.deleteDialog.confirm'),
      tone: 'danger',
    });
    if (!ok) return;
    home.remove.mutate(group, {
      onSuccess: () => {
        if (folderId === group.id) void navigate(allProjectsPath());
      },
    });
  };
  const folderMenu = (group: CodeProjectGroup) => ({
    onOpen: () => {
      void navigate(folderPath(group.id));
    },
    onRename: () => {
      setDialog({ kind: 'rename', group });
    },
    onTogglePin: () => {
      home.pin.mutate({ kind: 'group', targetId: group.id, pinned: group.pinnedAt === null });
    },
    onDelete: () => {
      void deleteFolder(group);
    },
  });

  const renderProject = ({ project }: ProjectItem) => {
    const pinned = pinnedProjects.has(project.id);
    return (
      <ProjectCard
        project={project}
        chip={projectChipOf(project, viewer)}
        activity={activityOf.get(project.id)}
        pinned={pinned}
        deleting={deletingId === project.id}
        onOpen={() => {
          void navigate(projectPath(project.id));
        }}
        onMove={() => {
          setDialog({ kind: 'move', project });
        }}
        onTogglePin={() => {
          home.pin.mutate({ kind: 'project', targetId: project.id, pinned: !pinned });
        }}
        onDelete={() => {
          onDeleteProject(project);
        }}
      />
    );
  };
  const itemsOf = (list: readonly CodeProject[]): readonly ProjectItem[] =>
    // A project's name is the person's own text.
    list.map((project) => ({ id: project.id, label: project.name as CopyText, project }));
  const onDrop = ({ itemId, targetId }: { readonly itemId: string; readonly targetId: string }): void => {
    const project = projects.find((one) => one.id === itemId);
    if (project === undefined) return;
    moveProject(project, targetId === TOP_LEVEL_TARGET ? null : (byId.get(targetId) ?? null));
  };

  const dialogs =
    dialog === null ? null : dialog.kind === 'move' ? (
      <MoveToFolderDialog
        projectName={dialog.project.name}
        groups={groups}
        currentGroupId={folderOfProject(dialog.project.id)?.id ?? null}
        onClose={() => {
          setDialog(null);
        }}
        onMove={(to) => {
          moveProject(dialog.project, to);
        }}
        onCreateAndMove={async (name) => {
          // The new folder is made with the project in it (out of any other) in one request.
          const created = await home.create.mutateAsync({ name, projectIds: [dialog.project.id] });
          toast.show({
            title: t('code.folders.move.moved', { name: dialog.project.name, folder: created.name }),
            tone: 'success',
          });
        }}
        onFailed={(error) => {
          home.failed(t('code.folders.move.failed'), error);
        }}
      />
    ) : (
      <FolderNameDialog
        {...(dialog.kind === 'rename'
          ? {
              title: t('code.folders.renameDialog.title', { name: dialog.group.name }),
              submitLabel: t('code.folders.renameDialog.submit'),
              initialName: dialog.group.name,
            }
          : { title: t('code.folders.create.title'), submitLabel: t('code.folders.create.submit') })}
        onClose={() => {
          setDialog(null);
        }}
        onSubmit={async (name) => {
          if (dialog.kind === 'rename') {
            await home.rename.mutateAsync({ groupId: dialog.group.id, name });
            return;
          }
          const created = await home.create.mutateAsync({ name });
          toast.show({ title: t('code.folders.create.created', { name: created.name }), tone: 'success' });
        }}
        onFailed={(error) => {
          home.failed(
            dialog.kind === 'rename' ? t('code.folders.renameDialog.failed') : t('code.folders.create.failed'),
            error,
          );
        }}
      />
    );

  const loadFailed = home.groups.isError ? (
    <Callout tone="warning" icon="warning" title={t('code.folders.loadFailed')}>
      <Button
        variant="secondary"
        onClick={() => {
          void home.groups.refetch();
        }}
      >
        {t('code.folders.retry')}
      </Button>
    </Callout>
  ) : null;

  // Until the folders have answered (or failed), nothing: cards drawn first would jump aside when the folders arrive,
  // under a press already on its way.
  if (home.groups.isPending) return null;

  if (folderId === null) {
    return (
      <Stack gap="3">
        <Inline gap="2" justify="between" align="center">
          <Heading level={2}>{t('code.projects.regionLabel')}</Heading>
          <Button
            variant="secondary"
            icon="folderPlus"
            onClick={() => {
              setDialog({ kind: 'create' });
            }}
          >
            {t('code.folders.new')}
          </Button>
        </Inline>
        {loadFailed}
        <FolderGrid<ProjectItem, FolderTarget>
          label={t('code.projects.gridLabel')}
          // A folder's name is the person's own text.
          targets={groups.map((group) => ({ id: group.id, label: group.name as CopyText, group }))}
          items={itemsOf(layout.topLevel)}
          renderTarget={({ group }) => (group === null ? null : <FolderCard group={group} {...folderMenu(group)} />)}
          renderItem={renderProject}
          onMove={onDrop}
        />
        {dialogs}
      </Stack>
    );
  }

  const group = byId.get(folderId);
  const crumbs = (name: string) => (
    <Breadcrumbs
      label={t('code.folders.breadcrumb')}
      items={[
        { id: 'all', label: t('code.folders.all'), to: allProjectsPath() },
        { id: folderId, label: name },
      ]}
    />
  );
  if (group === undefined) {
    // Gone, or the folders failed: say so, with the way back.
    return (
      <Stack gap="3">
        {loadFailed ?? (
          <EmptyState
            icon="folder"
            title={t('code.folders.inside.goneTitle')}
            description={t('code.folders.inside.goneDescription')}
            action={
              <Button
                variant="secondary"
                icon="arrowLeft"
                onClick={() => {
                  void navigate(allProjectsPath());
                }}
              >
                {t('code.folders.all')}
              </Button>
            }
          />
        )}
      </Stack>
    );
  }
  const menu = folderMenu(group);
  const inside = layout.inFolder(group.id);
  return (
    <Stack gap="3">
      {crumbs(group.name)}
      <Inline gap="2" justify="between" align="center">
        <Heading level={2}>{group.name}</Heading>
        <Menu
          label={t('code.folders.actions', { name: group.name })}
          icon="more"
          align="end"
          items={[
            { id: 'rename', label: t('code.folders.rename'), icon: 'edit', onSelect: menu.onRename },
            {
              id: 'pin',
              label: t(group.pinnedAt === null ? 'code.pinned.pin' : 'code.pinned.unpin'),
              icon: 'pin',
              onSelect: menu.onTogglePin,
            },
            { id: 'separator', separator: true },
            { id: 'delete', label: t('code.folders.delete'), icon: 'trash', danger: true, onSelect: menu.onDelete },
          ]}
        />
      </Inline>
      <FolderGrid<ProjectItem, FolderTarget>
        // A folder's name is the person's own text.
        label={group.name as CopyText}
        targets={[{ id: TOP_LEVEL_TARGET, label: t('code.folders.outTitle'), group: null }]}
        items={itemsOf(inside)}
        renderTarget={() => (
          <TopLevelCard
            onOpen={() => {
              void navigate(allProjectsPath());
            }}
          />
        )}
        renderItem={renderProject}
        onMove={onDrop}
      />
      {inside.length === 0 ? (
        <EmptyState
          icon="folderOpen"
          title={t('code.folders.inside.emptyTitle')}
          description={t('code.folders.inside.emptyDescription')}
        />
      ) : null}
      {dialogs}
    </Stack>
  );
}
