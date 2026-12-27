/**
 * An admin's "Everyone's projects" (2026-12-04, decision 2; `/code?projects=everyone`): every project of every
 * person and organisation on this app (`listCodeProjects` with `scope=all`), never mixed into the admin's own list.
 * Each card names its owner (a person's or an organisation's name, or Server) and opens the project by link, as an
 * admin may open any; its menu deletes it (an admin may). The person's folders and pins are their own projects': not
 * here. Four states through StateView. Only an admin is offered it (ProjectList); the engine refuses anyone else.
 */
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import type { CodeProject } from '../../../../api/contract/index.ts';
import { useServices } from '../../../../app/services.ts';
import { toAsyncState } from '../../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../../copy/index.ts';
import { FolderGrid, Heading, Stack, StateView, Text, type FolderGridTarget } from '@cuckcode/ui';
import { everyonesProjectsQuery } from '../../queries.ts';
import { ProjectCard } from './HomeCards.tsx';
import { projectChipOf } from './owner-chip.ts';
import { projectPath } from './paths.ts';
import { useChipViewer } from './use-viewer.ts';

interface ProjectItem {
  readonly id: string;
  readonly label: CopyText;
  readonly project: CodeProject;
}

const NO_TARGETS: readonly FolderGridTarget[] = [];

export function EveryonesProjects({
  deletingId,
  onDeleteProject,
}: {
  readonly deletingId: string | null;
  readonly onDeleteProject: (project: CodeProject) => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const navigate = useNavigate();
  const viewer = useChipViewer();
  const projects = useQuery(everyonesProjectsQuery(api));
  const state = toAsyncState(projects, () => void projects.refetch());
  return (
    <Stack gap="3">
      <Stack gap="1">
        <Heading level={2}>{t('code.projects.everyone.title')}</Heading>
        <Text tone="muted">{t('code.projects.everyone.description')}</Text>
      </Stack>
      <StateView
        state={state}
        label={t('code.projects.everyone.regionLabel')}
        errorTitle={t('code.projects.everyone.errorTitle')}
        isEmpty={(page) => page.data.length === 0}
        empty={{
          icon: 'routePeople',
          title: t('code.projects.everyone.empty.title'),
          description: t('code.projects.everyone.empty.description'),
        }}
      >
        {(page) => (
          <FolderGrid<ProjectItem, FolderGridTarget>
            label={t('code.projects.everyone.gridLabel')}
            targets={NO_TARGETS}
            // Newest first, as on the home; a project's name is its owner's own text.
            items={[...page.data]
              .reverse()
              .map((project) => ({ id: project.id, label: project.name as CopyText, project }))}
            renderTarget={() => null}
            renderItem={({ project }) => (
              <ProjectCard
                project={project}
                chip={projectChipOf(project, viewer, true)}
                activity={undefined}
                pinned={false}
                deleting={deletingId === project.id}
                onOpen={() => {
                  void navigate(projectPath(project.id));
                }}
                onDelete={() => {
                  onDeleteProject(project);
                }}
              />
            )}
          />
        )}
      </StateView>
    </Stack>
  );
}
