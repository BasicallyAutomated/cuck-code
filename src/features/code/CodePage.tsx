/**
 * /code: the coding workspace. Without `?project=` it is the project picker (the projects, a new one, the Chats with
 * no project and a new chat); `?chat=` opens one of those chats (./views/chats/ChatPage.tsx); with `?project=` it is the
 * project's workspace — the IDE on wide screens, review views on phones (./views/WorkspaceView.tsx) — on the
 * server's sandbox, or on the folder granted on this computer when desktop local mode is on and the user picks it.
 * Palette commands land here with `?do=` (go to file, run the tests, a new terminal) and act on the open project
 * (or the last one opened this session). Above every one of these pages sits the chat strip (./views/chat-strip): the
 * person's chats, running and waiting ones first, a dot on each with news. With `CAPABILITIES.code.enabled` off it
 * only says the workspace is off.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { CodeProject } from '../../api/contract/index.ts';
import { codeWorkspaceSwitches } from '../../app/code/switches.ts';
import { useLocalFolders } from '../../app/code/local/use-local-folders.ts';
import { useServices } from '../../app/services.ts';
import { paths } from '../../app/route-paths.ts';
import { ShellHeader, ShellPage, toAsyncState } from '../../app/shell/index.ts';
import { useCopy, type CopyText } from '../../copy/index.ts';
import { EmptyState, ErrorState, Inline, SegmentedControl, Skeleton, StateView, Text } from '@cuckcode/ui';
import { useWorkspaceBackend, type WorkspaceHost } from './backend/use-workspace-backend.ts';
import {
  CODE_ACTION_PARAM,
  CODE_CHAT_PARAM,
  CODE_CHOICES_PARAM,
  CODE_IMPORT_PARAM,
  CODE_OPEN_PARAM,
  CODE_PROJECT_PARAM,
  readCodeAction,
  readOpenTarget,
} from './params.ts';
import { projectQuery } from './queries.ts';
import { ChatPage } from './views/chats/ChatPage.tsx';
import { CodeChatStrip } from './views/chat-strip/CodeChatStrip.tsx';
import { ProjectList } from './views/ProjectList.tsx';
import { WorkspaceView } from './views/WorkspaceView.tsx';
import styles from './code.module.css';
import { useUpdateSearchParams } from '../../app/url-search.ts';

const ChoicesPage = lazy(() => import('./views/choices/ChoicesPage.tsx'));
const SharedOpenPage = lazy(() => import('./views/shared-open/SharedOpenPage.tsx'));
// The import page (`?import=`, opened from the project list's Import): its form, jobs and reports load with it.
const ImportPage = lazy(() =>
  import('./views/import/ImportPage.tsx').then((module) => ({ default: module.ImportPage })),
);

/** The project opened last this session: a palette command from another tab lands on it. */
let lastProjectId: string | null = null;

export function CodePage() {
  const t = useCopy();
  if (!CAPABILITIES.code.enabled) {
    return (
      <ShellPage title={t('shell.routes.code')}>
        <div className={styles['content']}>
          <EmptyState icon="routeCode" title={t('code.off.title')} description={t('code.off.description')} />
        </div>
      </ShellPage>
    );
  }
  return (
    <>
      {/* The chat strip (./views/chat-strip): one thin row of the person's chats above every Code page. */}
      <CodeChatStrip />
      <CodeWorkspacePage />
    </>
  );
}

function CodeWorkspacePage() {
  const [params] = useSearchParams();
  const setParams = useUpdateSearchParams();
  const projectId = params.get(CODE_PROJECT_PARAM);
  const action = readCodeAction(params.get(CODE_ACTION_PARAM));

  // A command from elsewhere (`/code?do=…`) opens the last project first.
  useEffect(() => {
    if (projectId === null && action !== null && lastProjectId !== null) {
      const next = new URLSearchParams({ [CODE_PROJECT_PARAM]: lastProjectId, [CODE_ACTION_PARAM]: action });
      setParams(() => next, { replace: true });
    }
  }, [projectId, action, setParams]);

  const choiceId = params.get(CODE_CHOICES_PARAM);
  const openTarget = readOpenTarget(params.get(CODE_OPEN_PARAM));
  if (projectId === null && (choiceId !== null || openTarget !== null)) {
    return (
      <Suspense fallback={<Skeleton lines={6} />}>
        {choiceId !== null ? (
          <ChoicesPage choiceId={choiceId} />
        ) : openTarget !== null ? (
          <SharedOpenPage target={openTarget} />
        ) : null}
      </Suspense>
    );
  }
  // A projectless chat (`?chat=`): the agent's conversation with no project around it.
  const chatId = params.get(CODE_CHAT_PARAM);
  if (projectId === null && chatId !== null) return <ChatPage key={chatId} sessionId={chatId} />;
  const importId = params.get(CODE_IMPORT_PARAM);
  if (projectId === null && importId !== null) {
    return (
      <Suspense fallback={<Skeleton lines={6} />}>
        <ImportPage key={importId} importId={importId} />
      </Suspense>
    );
  }
  if (projectId === null) return <ProjectList />;
  return (
    <ProjectPage
      key={projectId}
      projectId={projectId}
      action={action}
      onActionDone={() => {
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            next.delete(CODE_ACTION_PARAM);
            return next;
          },
          { replace: true },
        );
      }}
    />
  );
}

function ProjectPage({
  projectId,
  action,
  onActionDone,
}: {
  readonly projectId: string;
  readonly action: ReturnType<typeof readCodeAction>;
  readonly onActionDone: () => void;
}) {
  const t = useCopy();
  const { api } = useServices();
  const project = useQuery(projectQuery(api, projectId));
  useEffect(() => {
    if (project.data) lastProjectId = project.data.id;
  }, [project.data]);
  const state = toAsyncState(project, () => void project.refetch());
  const header = (title: string, actions?: ReactNode) => (
    <ShellHeader
      // A project's name is data.
      title={title as CopyText}
      back={{ to: paths.route('code'), label: t('code.workspace.back') }}
      {...(actions === undefined ? {} : { actions })}
    />
  );
  return (
    <div className={styles['page']}>
      {project.data === undefined ? header(t('shell.routes.code')) : null}
      <div className={styles['body']}>
        <StateView
          state={state}
          label={t('code.workspace.project')}
          errorTitle={t('code.workspace.errorTitle')}
          isEmpty={never}
          loading={
            <div className={styles['content']}>
              <Skeleton lines={6} />
            </div>
          }
        >
          {(loaded) => (
            <div className={styles['project']}>
              <ProjectWorkspace project={loaded} action={action} onActionDone={onActionDone} header={header} />
            </div>
          )}
        </StateView>
      </div>
    </div>
  );
}

/** A project is never "empty": it opens, or it fails. */
const never = (): boolean => false;

function ProjectWorkspace({
  project,
  action,
  onActionDone,
  header,
}: {
  readonly project: CodeProject;
  readonly action: ReturnType<typeof readCodeAction>;
  readonly onActionDone: () => void;
  readonly header: (title: string, actions?: ReactNode) => ReactNode;
}) {
  const t = useCopy();
  const { platform } = useServices();
  const switches = codeWorkspaceSwitches(platform.kind);
  const tools = switches.localMode ? (platform.localTools ?? null) : null;
  const folders = useLocalFolders(tools);
  const granted = folders.data?.some((folder) => folder.projectId === project.id) === true;
  const [host, setHost] = useState<WorkspaceHost>('server');
  const where: WorkspaceHost = granted ? host : 'server';
  const backend = useWorkspaceBackend(project.id, where, switches);

  const hostSwitch = !switches.localMode ? null : granted ? (
    <SegmentedControl
      label={t('code.workspace.where.label')}
      value={where}
      options={[
        { value: 'server', label: t('code.workspace.where.server'), icon: 'connector' },
        { value: 'local', label: t('code.workspace.where.local'), icon: 'folder' },
      ]}
      onChange={setHost}
    />
  ) : (
    <Text tone="muted" size="sm">
      {t('code.workspace.where.grantHint')}
    </Text>
  );
  const renderHeader = (actions: ReactNode): ReactNode =>
    header(
      project.name,
      hostSwitch === null && actions === null ? undefined : (
        <Inline gap="2" align="center" wrap>
          {hostSwitch}
          {actions}
        </Inline>
      ),
    );

  if (backend.status === 'loading') {
    return (
      <>
        {renderHeader(null)}
        <div className={styles['content']} aria-busy="true">
          <Skeleton lines={6} />
        </div>
      </>
    );
  }
  if (backend.status === 'error') {
    return (
      <>
        {renderHeader(null)}
        <div className={styles['content']}>
          <ErrorState
            title={t('code.workspace.where.failed')}
            error={backend.error}
            onRetry={() => {
              setHost('server');
            }}
          />
        </div>
      </>
    );
  }
  return (
    <WorkspaceView
      key={`${backend.backend.kind}:${project.id}`}
      project={project}
      backend={backend.backend}
      switches={switches}
      action={action}
      onActionDone={onActionDone}
      renderHeader={renderHeader}
    />
  );
}
