/**
 * Settings › Local folders (capability `code.localMode`, desktop only; contributed through
 * src/app/shell/settings-sections.ts): for each coding project, the folder on this computer its agent may work on —
 * chosen in the native folder picker, remembered, revocable — and that folder's local settings (when the agent must
 * ask, the test command, whether commits run git hooks). A test drive runs the agent on the folder. Where the
 * platform has no local mode (the web app, mobile) it says so.
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeProject } from '../../../api/contract/index.ts';
import { useCopy } from '../../../copy/index.ts';
import type { LocalFolder, LocalPermissionMode, PlatformLocalTools } from '../../../platform/index.ts';
import {
  Button,
  Inline,
  SegmentedControl,
  Select,
  SettingRow,
  StateView,
  Switch,
  Text,
  TextField,
  useConfirm,
  useToast,
} from '@cuckcode/ui';
import { useServices } from '../../services.ts';
import { allCodeProjects } from '../projects.ts';
import { toAsyncState } from '../../shell/async-state.ts';
import { LocalTestDrive } from './LocalTestDrive.tsx';
import { useLocalFolderActions, useLocalFolders, useLocalTools } from './use-local-folders.ts';

const PROJECTS_KEY = ['local-mode', 'projects'] as const;
const MODES: readonly LocalPermissionMode[] = ['ask', 'acceptEdits', 'plan'];

export function LocalFoldersSection() {
  const t = useCopy();
  const tools = useLocalTools();
  if (tools === null) {
    return (
      <SettingRow>
        <Text tone="muted">{t('localMode.settings.notHere')}</Text>
      </SettingRow>
    );
  }
  return <LocalFolders tools={tools} />;
}

function LocalFolders({ tools }: { readonly tools: PlatformLocalTools }) {
  const t = useCopy();
  const { api } = useServices();
  const projects = useQuery({ queryKey: PROJECTS_KEY, queryFn: ({ signal }) => allCodeProjects(api, signal) });
  const folders = useLocalFolders(tools);
  const combined =
    projects.status === 'success' && folders.status === 'success'
      ? { status: 'success' as const, data: { projects: projects.data.data, folders: folders.data }, error: null }
      : projects.status === 'error' || folders.status === 'error'
        ? { status: 'error' as const, data: undefined, error: projects.error ?? folders.error }
        : { status: 'pending' as const, data: undefined, error: null };
  const state = toAsyncState(combined, () => {
    void projects.refetch();
    void folders.refetch();
  });
  return (
    <>
      <SettingRow>
        <Text tone="muted">{t('localMode.settings.intro')}</Text>
      </SettingRow>
      <StateView
        state={state}
        label={t('localMode.settings.loading')}
        isEmpty={(data) => data.projects.length === 0}
        empty={{ title: t('localMode.settings.empty.title'), description: t('localMode.settings.empty.description') }}
      >
        {(data) => <ProjectFolders tools={tools} projects={data.projects} folders={data.folders} />}
      </StateView>
    </>
  );
}

function ProjectFolders({
  tools,
  projects,
  folders,
}: {
  readonly tools: PlatformLocalTools;
  readonly projects: readonly CodeProject[];
  readonly folders: readonly LocalFolder[];
}) {
  const t = useCopy();
  const [chosen, setChosen] = useState<string>(() => projects[0]?.id ?? '');
  const project = projects.find((entry) => entry.id === chosen) ?? projects[0];
  if (project === undefined) return null;
  const folder = folders.find((entry) => entry.projectId === project.id) ?? null;
  return (
    <>
      {projects.length > 1 ? (
        <SettingRow>
          <Select
            label={t('localMode.settings.project')}
            value={project.id}
            options={projects.map((entry) => ({
              value: entry.id,
              label: t('localMode.settings.projectName', { name: entry.name }),
            }))}
            onChange={setChosen}
          />
        </SettingRow>
      ) : null}
      <ProjectFolder key={project.id} tools={tools} project={project} folder={folder} />
    </>
  );
}

function ProjectFolder({
  tools,
  project,
  folder,
}: {
  readonly tools: PlatformLocalTools;
  readonly project: CodeProject;
  readonly folder: LocalFolder | null;
}) {
  const t = useCopy();
  const toast = useToast();
  const confirm = useConfirm();
  const { grant, revoke, configure } = useLocalFolderActions(tools);
  const [testCommand, setTestCommand] = useState(folder?.settings.testCommand ?? '');

  const failed = (error: unknown) => {
    const code = error instanceof Error ? error.message : 'failed';
    const title =
      code === 'too-broad'
        ? t('localMode.settings.errors.tooBroad')
        : code === 'not-enabled'
          ? t('localMode.settings.errors.notEnabled')
          : t('localMode.settings.errors.failed');
    toast.show({ title, tone: 'danger' });
  };

  const choose = () => {
    grant.mutate(
      {
        projectId: project.id,
        title: t('localMode.settings.pickerTitle', { project: project.name }),
        testCommand: project.settings.testCommand,
      },
      {
        onSuccess: (granted) => {
          if (granted) setTestCommand(granted.settings.testCommand ?? '');
        },
        onError: failed,
      },
    );
  };

  const stopSharing = async (granted: LocalFolder) => {
    const yes = await confirm({
      title: t('localMode.settings.revokeConfirm.title'),
      description: t('localMode.settings.revokeConfirm.description', { folder: granted.name }),
      confirmLabel: t('localMode.settings.revokeConfirm.confirm'),
      cancelLabel: t('localMode.settings.revokeConfirm.cancel'),
      tone: 'danger',
    });
    if (yes) revoke.mutate(granted, { onError: failed });
  };

  const save = (granted: LocalFolder, patch: Partial<LocalFolder['settings']>) => {
    configure.mutate(
      { projectId: granted.projectId, settings: { ...granted.settings, ...patch } },
      { onError: failed },
    );
  };

  const folderText =
    folder === null
      ? t('localMode.settings.noFolder')
      : folder.available
        ? folder.path
        : t('localMode.settings.folderMissing');

  return (
    <>
      <SettingRow description={t('localMode.settings.folder')}>
        <Inline gap="2" align="center" justify="between" wrap>
          <Text mono={folder?.available === true} truncate tone={folder?.available === false ? 'warning' : 'default'}>
            {folderText}
          </Text>
          <Inline gap="2" wrap>
            <Button variant="secondary" loading={grant.isPending} onClick={choose}>
              {folder === null ? t('localMode.settings.choose') : t('localMode.settings.change')}
            </Button>
            {folder === null ? null : (
              <Button
                variant="ghost"
                loading={revoke.isPending}
                onClick={() => {
                  void stopSharing(folder);
                }}
              >
                {t('localMode.settings.revoke')}
              </Button>
            )}
          </Inline>
        </Inline>
      </SettingRow>
      {folder === null ? null : (
        <>
          <SettingRow description={t('localMode.settings.mode.description')}>
            <SegmentedControl
              label={t('localMode.settings.mode.label')}
              value={folder.settings.mode}
              options={MODES.map((mode) => ({ value: mode, label: t(`localMode.settings.mode.${mode}`) }))}
              onChange={(mode) => {
                save(folder, { mode });
              }}
            />
          </SettingRow>
          <SettingRow>
            <Inline gap="2" align="end" wrap>
              <TextField
                label={t('localMode.settings.testCommand.label')}
                description={t('localMode.settings.testCommand.description')}
                value={testCommand}
                onChange={setTestCommand}
                autoComplete="off"
              />
              <Button
                variant="secondary"
                loading={configure.isPending}
                disabled={testCommand.trim() === (folder.settings.testCommand ?? '')}
                onClick={() => {
                  const trimmed = testCommand.trim();
                  save(folder, { testCommand: trimmed === '' ? null : trimmed });
                }}
              >
                {t('localMode.settings.saveTestCommand')}
              </Button>
            </Inline>
          </SettingRow>
          <SettingRow>
            <Switch
              label={t('localMode.settings.gitHooks.label')}
              description={t('localMode.settings.gitHooks.description')}
              checked={folder.settings.runGitHooks}
              onChange={(runGitHooks) => {
                save(folder, { runGitHooks });
              }}
            />
          </SettingRow>
          {folder.available ? (
            <LocalTestDrive tools={tools} projectId={project.id} mode={folder.settings.mode} />
          ) : null}
        </>
      )}
    </>
  );
}

export const Component = LocalFoldersSection;
