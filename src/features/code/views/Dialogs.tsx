/**
 * The workspace's dialogs: Go to file (the CommandPalette over the project's file paths, filtered by the backend)
 * and Project settings (a FormDialog: the agent's permission mode, the test command, the default worker model
 * (./project-settings/DefaultWorkerModelSelect.tsx), whether commits run the repository's git hooks — off by
 * default —, its own licence actions over the organisation's safety policy (./project-settings/LicenceSettings.tsx),
 * the supervisor's protections (./project-settings/SupervisorProtections.tsx, saved by their own endpoint when one
 * moved) and, last, Delete project: ./project-delete/useDeleteProject.ts).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  CODE_TEST_POLICIES,
  type CodeProject,
  type CodeProjectLicences,
  type CodeTestPolicy,
  type PermissionMode,
} from '../../../api/contract/index.ts';
import { useServices } from '../../../app/services.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  CheckboxGroup,
  CommandPalette,
  FormDialog,
  Inline,
  PermissionModeSelect,
  RadioGroup,
  Stack,
  Switch,
  Text,
  TextField,
  fileIconName,
  useToast,
  type CommandPaletteGroup,
} from '@cuckcode/ui';
import { CODE_QUERY_KEY, projectsQuery } from '../queries.ts';
import { useWorkspace } from '../state/workspace.ts';
import { DefaultWorkerModelSelect } from './project-settings/DefaultWorkerModelSelect.tsx';
import { FrontierCapField } from './project-settings/FrontierCapField.tsx';
import { LaneSeedFilesField } from './project-settings/LaneSeedFilesField.tsx';
import { seedFilesOf, seedFilesText } from './project-settings/lane-seed-files.ts';
import { LicenceSettings } from './project-settings/LicenceSettings.tsx';
import { type ProtectionLayer } from './project-settings/protection-layer.ts';
import { SupervisorProtections } from './project-settings/SupervisorProtections.tsx';

/** How many projects one may be linked to (the server keeps at most this many too). */
const MAX_RELATED = 5;

export function GoToFile({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useCopy();
  const { backend, keys, openFile } = useWorkspace();
  const [query, setQuery] = useState('');
  const files = useQuery({
    queryKey: keys.files(query),
    queryFn: ({ signal }) => backend.listFiles(query, signal),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const groups: readonly CommandPaletteGroup[] = [
    {
      id: 'files',
      label: t('code.goToFile.group'),
      items: (files.data?.paths ?? []).map((path) => {
        const slash = path.lastIndexOf('/');
        return {
          id: path,
          title: path.slice(slash + 1),
          ...(slash < 0 ? {} : { hint: path.slice(0, slash) }),
          icon: fileIconName(path),
        };
      }),
    },
  ];
  return (
    <CommandPalette
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery('');
        onOpenChange(next);
      }}
      label={t('code.goToFile.label')}
      placeholder={t('code.goToFile.placeholder')}
      emptyLabel={t('code.goToFile.empty')}
      groups={groups}
      query={query}
      onQueryChange={setQuery}
      filter={null}
      loading={files.isFetching}
      onSelect={(item) => {
        openFile(item.id);
      }}
    />
  );
}

export function ProjectSettingsDialog({
  project,
  onClose,
  onDelete,
}: {
  readonly project: CodeProject;
  readonly onClose: () => void;
  /** Delete project (the settings close first: the confirm asks on its own). */
  readonly onDelete: () => void;
}) {
  const t = useCopy();
  const toast = useToast();
  const { api } = useServices();
  const client = useQueryClient();
  const { switches } = useWorkspace();
  const [mode, setMode] = useState<PermissionMode>(project.permissionMode);
  const [testCommand, setTestCommand] = useState(project.settings.testCommand ?? '');
  const [runGitHooks, setRunGitHooks] = useState(project.settings.runGitHooks);
  // Every chat in its own lane (2026-11-30): off by default; a chat can still ask for one.
  const [chatLanes, setChatLanes] = useState(project.settings.chatLanes);
  const [testPolicy, setTestPolicy] = useState<CodeTestPolicy>(project.settings.testPolicy);
  // The projects this one is linked to: every reply opens with what is happening in them (2026-11-26).
  const [related, setRelated] = useState<readonly string[]>(project.settings.relatedProjects);
  // What a subagent on this app's own agent runs on when its parent names no model (2026-11-29).
  const [workerModel, setWorkerModel] = useState<string | null>(project.settings.defaultWorkerModel);
  // Frontier calls one session may make before its Frontier worker is stopped (null: the field is emptied).
  const [frontierCap, setFrontierCap] = useState<number | null>(project.settings.frontierCap ?? 3);
  // Gitignored files lent to each new lane, one glob per line (2026-12-08).
  const [seedFiles, setSeedFiles] = useState(seedFilesText(project.settings.laneSeedFiles ?? ['.env*']));
  // The project's own licence actions over the organisation's safety policy (2026-11-30); none: the organisation's.
  const [licences, setLicences] = useState<CodeProjectLicences>(project.settings.licences);
  // The supervisor's protections, the project's own layer (null: untouched, so nothing of it is saved).
  const [protections, setProtections] = useState<ProtectionLayer | null>(null);
  const others = useQuery({ ...projectsQuery(api), select: (page) => page.data.filter((p) => p.id !== project.id) });
  const save = useMutation({
    mutationFn: async () => {
      if (protections !== null) {
        await api.updateCodeSupervisorProtections(project.id, { scope: 'project', protections });
      }
      return api.updateCodeProject(project.id, {
        permissionMode: mode,
        settings: {
          testCommand: testCommand.trim() === '' ? null : testCommand.trim(),
          runGitHooks,
          chatLanes,
          testPolicy,
          relatedProjects: related,
          defaultWorkerModel: workerModel,
          // Only reached with a number: an emptied field keeps the form open (onSubmit below).
          frontierCap: frontierCap ?? project.settings.frontierCap ?? 3,
          laneSeedFiles: seedFilesOf(seedFiles),
          licences,
        },
      });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: CODE_QUERY_KEY });
      toast.show({ title: t('code.settings.saved'), tone: 'success' });
      onClose();
    },
    onError: (error) => {
      toast.show({
        title: t('code.settings.failed'),
        description: t(`errors.code.${toApiErrorBody(error).code}`),
        tone: 'danger',
      });
    },
  });
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('code.settings.title')}
      description={t('code.settings.description', { name: project.name })}
      submitLabel={t('code.settings.submit')}
      pending={save.isPending}
      onSubmit={() => {
        if (frontierCap === null) return;
        save.mutate();
      }}
    >
      <Stack gap="4">
        <PermissionModeSelect
          id="code-settings-mode"
          label={t('code.settings.mode')}
          description={t('code.settings.modeDescription')}
          value={mode}
          onChange={setMode}
        />
        <TextField
          id="code-settings-tests"
          label={t('code.settings.testCommand')}
          description={t('code.settings.testCommandDescription')}
          value={testCommand}
          onChange={setTestCommand}
          autoComplete="off"
        />
        <RadioGroup<CodeTestPolicy>
          id="code-settings-test-policy"
          label={t('code.settings.testPolicy')}
          description={t('code.settings.testPolicyDescription')}
          value={testPolicy}
          onChange={setTestPolicy}
          options={CODE_TEST_POLICIES.map((value) => ({
            value,
            label: t(`code.settings.testPolicies.${value}.label`),
            description: t(`code.settings.testPolicies.${value}.description`),
          }))}
        />
        <DefaultWorkerModelSelect value={workerModel} onChange={setWorkerModel} />
        <FrontierCapField value={frontierCap} onChange={setFrontierCap} />
        <LaneSeedFilesField value={seedFiles} onChange={setSeedFiles} />
        {others.data === undefined || others.data.length === 0 ? null : (
          <CheckboxGroup
            label={t('code.settings.related')}
            description={t('code.settings.relatedDescription', { max: String(MAX_RELATED) })}
            groups={[
              {
                id: 'projects',
                options: others.data.map((other) => ({
                  value: other.id,
                  label: t('code.settings.relatedOption', { name: other.name }),
                  disabled: !related.includes(other.id) && related.length >= MAX_RELATED,
                })),
              },
            ]}
            value={related.filter((id) => others.data.some((other) => other.id === id))}
            onChange={(next) => {
              setRelated(next.slice(0, MAX_RELATED));
            }}
          />
        )}
        {switches.git ? (
          <Switch
            id="code-settings-hooks"
            label={t('code.settings.gitHooks')}
            description={t('code.settings.gitHooksDescription')}
            checked={runGitHooks}
            onChange={setRunGitHooks}
          />
        ) : null}
        {switches.git ? (
          <Switch
            id="code-settings-chat-lanes"
            label={t('code.settings.chatLanes')}
            description={t('code.settings.chatLanesDescription')}
            checked={chatLanes}
            onChange={setChatLanes}
          />
        ) : null}
        <LicenceSettings value={licences} onChange={setLicences} />
        <SupervisorProtections projectId={project.id} value={protections} onChange={setProtections} />
        {switches.localMode ? <Text tone="muted">{t('code.settings.localNote')}</Text> : null}
        <Stack gap="2">
          <Text weight="semibold">{t('code.deleteProject.section')}</Text>
          <Text tone="muted">{t('code.deleteProject.sectionDescription')}</Text>
          <Inline>
            <Button variant="danger" icon="trash" onClick={onDelete}>
              {t('code.deleteProject.action')}
            </Button>
          </Inline>
        </Stack>
      </Stack>
    </FormDialog>
  );
}
