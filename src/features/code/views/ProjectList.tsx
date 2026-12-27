/**
 * The project picker (/code without a project): the projects as CARDS with the person's folders among them
 * (./project-groups/ProjectsHome.tsx: drag a project onto a folder, or Move to folder… in its menu; `?folder=<id>`
 * opens one), New project (a FormDialog: a name, where it lives and where its files start from), and New chat with the
 * Chats list (./chats: a chat with no project, never a Scratch project), with the Pinned section above them all
 * (./sessions/PinnedSection.tsx: pinned chats, projects and folders), and Archived and Trash below them
 * (./sessions/ShelfSection.tsx). Inside a folder only its projects show. Four
 * states through StateView.
 *
 * Accounts phase 3c (2026-12-04): a new project is personal in the Personal view; in a shared organisation the
 * person picks it or Personal (the organisation by default). An admin switches between their own projects and
 * Everyone's projects (`?projects=everyone`, ./project-groups/EveryonesProjects.tsx), never mixed in one list.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { CodeProject, CodeProjectScope, CodeProjectSource } from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { useAccountAccess } from '../../../app/shell/account/account-access.ts';
import { useLayoutClass } from '../../../app/shell/layout.ts';
import { paths } from '../../../app/route-paths.ts';
import { ShellPage, toApiErrorBody, toAsyncState } from '../../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../../copy/index.ts';
import {
  Button,
  FormDialog,
  IconButton,
  Inline,
  RadioGroup,
  SegmentedControl,
  Stack,
  StateView,
  Text,
  TextField,
  useToast,
  type FormFieldError,
} from '@cuckcode/ui';
import {
  CODE_GROUP_PARAM,
  CODE_IMPORT_NEW,
  CODE_IMPORT_PARAM,
  CODE_PROJECTS_EVERYONE,
  CODE_PROJECTS_VIEW_PARAM,
} from '../params.ts';
import { CODE_PROJECTS_QUERY_KEY, projectsQuery } from '../queries.ts';
import styles from '../code.module.css';
import { ScratchSection } from './project-folders/ScratchSection.tsx';
import { ShelfSection } from './sessions/ShelfSection.tsx';
import { ChatsSection } from './chats/ChatsSection.tsx';
import { PinnedSection } from './sessions/PinnedSection.tsx';
import { useNewChat } from './chats/use-new-chat.ts';
import { useDeleteProject } from './project-delete/useDeleteProject.ts';
import { EveryonesProjects } from './project-groups/EveryonesProjects.tsx';
import { allProjectsPath, everyonesProjectsPath, projectPath } from './project-groups/paths.ts';
import { ProjectsHome } from './project-groups/ProjectsHome.tsx';
import { PINS_QUERY_KEY, PROJECT_ACTIVITY_QUERY_KEY, PROJECT_GROUPS_QUERY_KEY } from './project-groups/queries.ts';
import { useCurrentPlace } from './project-groups/use-viewer.ts';

/** The new-project form's field ids. */
const NAME_FIELD = 'code-project-name';
const PLACE_FIELD = 'code-project-place';
const SOURCE_FIELD = 'code-project-source';

/** Whose projects the picker lists: the person's own view, or (admins) everyone's. */
type ProjectsView = 'mine' | 'everyone';

export function ProjectList() {
  const t = useCopy();
  const { api } = useServices();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const folderId = params.get(CODE_GROUP_PARAM);
  // Everyone's projects is an admin's alone (anyone else's link to it shows their own projects).
  const { appAdmin } = useAccountAccess();
  const view: ProjectsView =
    appAdmin && params.get(CODE_PROJECTS_VIEW_PARAM) === CODE_PROJECTS_EVERYONE ? 'everyone' : 'mine';
  const projects = useQuery(projectsQuery(api));
  const [creating, setCreating] = useState(false);
  // A deleted project leaves its folder and its pin with it (the server drops both): read them again.
  const deletion = useDeleteProject({
    onDeleted: () => {
      for (const queryKey of [PROJECT_GROUPS_QUERY_KEY, PINS_QUERY_KEY, PROJECT_ACTIVITY_QUERY_KEY]) {
        void client.invalidateQueries({ queryKey });
      }
    },
  });
  const state = toAsyncState(projects, () => void projects.refetch());
  const chat = useNewChat();
  // On a phone the header's three actions are icons, each named (and its tooltip) by the label it shows elsewhere, so
  // the title, the actions, the bell and the picture keep one row (at 390 px, and down to 356). Labelled, they took
  // three rows there. Narrower, or at 200% text, the header wraps as it always may.
  const compact = useLayoutClass() === 'compact';
  const openNewProject = () => {
    setCreating(true);
  };
  const openImport = () => {
    void navigate(`${paths.route('code')}?${CODE_IMPORT_PARAM}=${CODE_IMPORT_NEW}`);
  };
  // A chat with no project (2026-11-24): never a Scratch project, no folder.
  const newChat = compact ? (
    <IconButton
      variant="secondary"
      icon="assistant"
      label={t('code.chats.new')}
      disabled={chat.pending}
      onClick={chat.start}
    />
  ) : (
    <Button variant="secondary" icon="assistant" disabled={chat.pending} onClick={chat.start}>
      {t('code.chats.new')}
    </Button>
  );
  const newProjectButton = (
    <Button variant="primary" icon="plus" onClick={openNewProject}>
      {t('code.projects.new')}
    </Button>
  );
  const newProject = compact ? (
    <IconButton variant="primary" icon="plus" label={t('code.projects.new')} onClick={openNewProject} />
  ) : (
    newProjectButton
  );
  const importProjects = compact ? (
    <IconButton variant="secondary" icon="upload" label={t('code.imports.open')} onClick={openImport} />
  ) : (
    <Button variant="secondary" icon="upload" onClick={openImport}>
      {t('code.imports.open')}
    </Button>
  );
  const atTop = folderId === null && view === 'mine';
  const viewSwitch = appAdmin ? (
    <SegmentedControl<ProjectsView>
      label={t('code.projects.view.label')}
      value={view}
      options={[
        { value: 'mine', label: t('code.projects.view.mine'), icon: 'user' },
        { value: 'everyone', label: t('code.projects.view.everyone'), icon: 'routePeople' },
      ]}
      onChange={(next) => {
        void navigate(next === 'everyone' ? everyonesProjectsPath() : allProjectsPath());
      }}
    />
  ) : null;
  return (
    <ShellPage
      title={t('shell.routes.code')}
      actions={
        <>
          {newChat}
          {importProjects}
          {newProject}
        </>
      }
    >
      <div className={[styles['content'], styles['sections']].join(' ')}>
        {folderId === null && viewSwitch !== null ? <Inline>{viewSwitch}</Inline> : null}
        {/* Pins from every project first (2026-11-25): kept at the top until they are done. */}
        {atTop ? <PinnedSection /> : null}
        {view === 'everyone' ? (
          <EveryonesProjects
            deletingId={deletion.busyId}
            onDeleteProject={(project) => {
              deletion.start(project);
            }}
          />
        ) : (
          <StateView
            state={state}
            label={t('code.projects.regionLabel')}
            errorTitle={t('code.projects.errorTitle')}
            isEmpty={(page) => page.data.length === 0}
            empty={{
              icon: 'routeCode',
              title: t('code.projects.empty.title'),
              description: t('code.projects.empty.description'),
              action: newProjectButton,
            }}
          >
            {(page) => (
              <ProjectsHome
                projects={[...page.data].reverse()}
                folderId={folderId}
                deletingId={deletion.busyId}
                onDeleteProject={(project) => {
                  deletion.start(project);
                }}
              />
            )}
          </StateView>
        )}
        {atTop ? <ChatsSection /> : null}
        {atTop ? <ScratchSection /> : null}
        {atTop ? <ShelfSection /> : null}
      </div>
      {creating ? (
        <CreateProjectDialog
          onClose={() => {
            setCreating(false);
          }}
          onCreated={(project) => {
            setCreating(false);
            void navigate(projectPath(project.id));
          }}
        />
      ) : null}
    </ShellPage>
  );
}

type SourceKind = Exclude<CodeProjectSource['kind'], 'git'>;

/** Where a new project lives, in a shared organisation's view: the organisation's, or the person's own. */
type PlaceChoice = Extract<CodeProjectScope, 'org' | 'personal'>;

function CreateProjectDialog({
  onClose,
  onCreated,
}: {
  readonly onClose: () => void;
  readonly onCreated: (project: CodeProject) => void;
}) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const [name, setName] = useState('');
  const [source, setSource] = useState<SourceKind>('sample');
  const place = useCurrentPlace();
  // The person's pick, once they make one; until then the current view's: the organisation's in its view.
  const [picked, setPicked] = useState<PlaceChoice | null>(null);
  const choice: PlaceChoice = picked ?? (place.kind === 'organization' ? 'org' : 'personal');
  // Personal in the Personal view; unknown (organisations loading, or none in this build): where the engine puts it.
  const scope: CodeProjectScope | undefined =
    place.kind === 'organization' ? choice : place.kind === 'personal' ? 'personal' : undefined;
  const [errors, setErrors] = useState<readonly FormFieldError[]>([]);
  const create = useMutation({
    mutationFn: () =>
      api.createCodeProject({
        name: name.trim(),
        ...(scope === undefined ? {} : { scope }),
        source: { kind: source },
      }),
    onSuccess: async (project) => {
      await client.invalidateQueries({ queryKey: CODE_PROJECTS_QUERY_KEY });
      onCreated(project);
    },
    onError: (error) => {
      toast.show({
        title: t('code.projects.create.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  const nameError = errors.find((error) => error.fieldId === NAME_FIELD)?.message;
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('code.projects.create.title')}
      submitLabel={t('code.projects.create.submit')}
      pending={create.isPending}
      errors={errors}
      onSubmit={() => {
        if (name.trim() === '') {
          setErrors([{ fieldId: NAME_FIELD, message: t('code.projects.create.nameRequired') }]);
          return;
        }
        setErrors([]);
        create.mutate();
      }}
    >
      <Stack gap="4">
        <TextField
          id={NAME_FIELD}
          label={t('code.projects.create.name')}
          value={name}
          onChange={(value) => {
            setName(value);
            if (value.trim() !== '') setErrors([]);
          }}
          required
          autoComplete="off"
          {...(nameError === undefined ? {} : { error: nameError })}
        />
        {place.kind === 'organization' ? (
          <RadioGroup<PlaceChoice>
            id={PLACE_FIELD}
            label={t('code.projects.create.place')}
            value={choice}
            onChange={setPicked}
            options={[
              {
                value: 'org',
                // The organisation's name is data.
                label: place.organization.name as CopyText,
                description: t('code.projects.create.placeOrgDescription', { name: place.organization.name }),
              },
              {
                value: 'personal',
                label: t('code.projects.create.placePersonal'),
                description: t('code.projects.create.placePersonalDescription'),
              },
            ]}
          />
        ) : place.kind === 'personal' ? (
          <Text size="sm" tone="muted">
            {t('code.projects.create.personalHint')}
          </Text>
        ) : null}
        <RadioGroup
          id={SOURCE_FIELD}
          label={t('code.projects.create.source')}
          value={source}
          onChange={setSource}
          options={[
            {
              value: 'sample',
              label: t('code.projects.create.sample'),
              description: t('code.projects.create.sampleDescription'),
            },
            {
              value: 'appSource',
              label: t('code.projects.create.appSource'),
              description: t('code.projects.create.appSourceDescription'),
            },
            {
              value: 'empty',
              label: t('code.projects.create.empty'),
              description: t('code.projects.create.emptyDescription'),
            },
          ]}
        />
      </Stack>
    </FormDialog>
  );
}
