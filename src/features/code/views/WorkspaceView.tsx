/**
 * One open project's workspace. It creates what the views share (the document model, the agent conversation, the
 * terminals, the test run, the problems, the editor's tabs) for one backend, provides them, and lays them out:
 *  - medium and expanded: the IDE (WorkspaceLayout: the side bar's Files / Search / Changes / Checkpoints, the
 *    editor group over the bottom panel, the agent column, the status bar);
 *  - compact (phones): chat first (./phone/PhoneWorkspace.tsx, A2.38) — the progress timeline with large approval
 *    cards, one file's diff at a time, a read-only terminal with the key bar, and Files; no editing.
 * It ends everything it opened when it unmounts (leaving the tab, another project, another host).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { brand } from '#brand';
import { useNavigate } from 'react-router';
import type { CodeProject } from '../../../api/contract/index.ts';
import type { CodeWorkspaceSwitches } from '../../../app/code/switches.ts';
import type { CodeWorkspaceBackend } from '@cuckcode/ui/code';
import { paths } from '../../../app/route-paths.ts';
import { useServices } from '../../../app/services.ts';
import { useHideBottomTabs, useShellLayout } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  IconButton,
  PanelTabs,
  Spinner,
  StatusBar,
  WorkspaceLayout,
  codeLanguageLabel,
  type CodeCursor,
  type WorkspaceLayoutSizes,
} from '@cuckcode/ui';
import type { CodeAction } from '../params.ts';
import { workspaceKeys } from '../queries.ts';
import { createWorkspaceAgent } from '../state/chat-mode.ts';
import { preparePage } from '../state/prepare-page.ts';
import { EditorCursorContext } from '../state/cursor.ts';
import { createDocumentModel } from '../state/documents.ts';
import { useProblems, useTerminals, useTestRun } from '../state/panels.ts';
import {
  WorkspaceContext,
  fileEntry,
  selectMode,
  selectSessionId,
  useAgentSelector,
  useEditorTabs,
  useWorkspace,
  useWorkspaceRefresh,
  type WorkspaceValue,
} from '../state/workspace.ts';
import { usePanelRequests } from '../state/panel-requests.ts';
import { CHAT_SECTION, openAgentSection } from './agent-sections.ts';
import { AgentPanel } from './AgentPanel.tsx';
import { useOpenChatPublisher } from './chat-strip/open-chat.ts';
import { useSessionParam } from './chat-strip/use-session-param.ts';
import { BottomPanel, type BottomView } from './BottomPanel.tsx';
import { GoToFile, ProjectSettingsDialog } from './Dialogs.tsx';
import { useDeleteProject } from './project-delete/useDeleteProject.ts';
import { EditorGroup } from './EditorGroup.tsx';
import { BOTTOM_PANELS, SIDEBAR_PANELS } from '../panels/builtin.ts';
import { panelTabs } from '../panels/registry.ts';
import styles from '../code.module.css';

// The phone layout (A2.38) is its own chunk: a wide screen never loads its timeline, cards and key bar.
const PhoneWorkspace = lazy(() =>
  import('./phone/PhoneWorkspace.tsx').then((module) => ({ default: module.PhoneWorkspace })),
);

/**
 * The splits' sizes, kept for the session (the layout is the same for every project). They start with the chat as wide
 * as the editor (2026-11-26: at 1024 px the library's default left the agent a 280 px column, "squished to nothing").
 */
let rememberedSizes: Partial<WorkspaceLayoutSizes> = { sidebar: 16, center: 50 };
/** A tablet's start, until the person drags a divider: the chat takes 60% beside a narrow side bar. */
const MEDIUM_SIZES: Partial<WorkspaceLayoutSizes> = { sidebar: 14, center: 40 };
let resized = false;

export interface WorkspaceViewProps {
  readonly project: CodeProject;
  readonly backend: CodeWorkspaceBackend;
  readonly switches: CodeWorkspaceSwitches;
  /** A palette command to run once (`?do=`), then `onActionDone`. */
  readonly action: CodeAction | null;
  readonly onActionDone: () => void;
  /** The page header's controls for this workspace go here (the where-it-runs switch, settings, toggles). */
  readonly renderHeader: (actions: ReactNode) => ReactNode;
}

export function WorkspaceView({ project, backend, switches, action, onActionDone, renderHeader }: WorkspaceViewProps) {
  const { api, markdown } = useServices();
  const client = useQueryClient();
  const [documents] = useState(() => createDocumentModel(backend));
  const refresh = useWorkspaceRefresh(backend, documents);
  // One controller for every chat of the workspace, each chat keeping its own mode (../state/chat-mode.ts).
  const [agent] = useState(() =>
    createWorkspaceAgent({
      api,
      backend,
      markdown,
      switches,
      permissionMode: project.permissionMode,
      onFilesChanged: refresh,
      prepare: preparePage(client, api),
    }),
  );
  const editor = useEditorTabs(documents);
  const terminals = useTerminals(backend, switches.terminal);
  const tests = useTestRun(backend, switches.tests);
  const problems = useProblems(backend);

  useEffect(() => {
    void agent.start();
    return () => {
      agent.dispose();
    };
  }, [agent]);
  // The chat strip above the page (./chat-strip): it marks the chat open here, and `?session=` switches to one.
  useOpenChatPublisher(agent);
  useSessionParam(agent);
  useEffect(
    () => () => {
      documents.dispose();
    },
    [documents],
  );
  useEffect(() => backend.onFilesChanged(refresh), [backend, refresh]);

  const openFile = useCallback(
    (path: string, at?: { readonly line: number; readonly column?: number }) => {
      editor.open(fileEntry(path), at);
    },
    [editor],
  );
  const keys = useMemo(() => workspaceKeys(project.id, backend.kind), [project.id, backend.kind]);
  const value = useMemo<WorkspaceValue>(
    () => ({
      project,
      backend,
      switches,
      keys,
      documents,
      agent,
      editor,
      terminals,
      tests,
      problems,
      openFile,
      refresh,
    }),
    [project, backend, switches, keys, documents, agent, editor, terminals, tests, problems, openFile, refresh],
  );
  const { layout } = useShellLayout();
  const t = useCopy();
  // A phone on its side is wide enough for the IDE's layout but too short for its panes: it gets the phone workspace
  // too (2026-11-26: the IDE left its chat 78 px of a 390 px screen).
  const short = useShortScreen();
  const phone = layout === 'compact' || short;
  // A phone in a session: the app's bottom tabs step aside for the session's own (A2.40, UI-SPEC § 9.1).
  useHideBottomTabs(layout === 'compact');
  return (
    <WorkspaceContext value={value}>
      {phone ? (
        <Suspense fallback={<Spinner label={t('code.workspace.loading')} />}>
          <PhoneWorkspace renderHeader={renderHeader} />
        </Suspense>
      ) : (
        <WideWorkspace
          medium={layout === 'medium'}
          action={action}
          onActionDone={onActionDone}
          renderHeader={renderHeader}
        />
      )}
    </WorkspaceContext>
  );
}

/** A touch screen shorter than the brand's medium breakpoint (a phone on its side), live. */
const SHORT_SCREEN = `(pointer: coarse) and (max-height: ${String(brand.breakpoints.medium - 1)}px)`;
function useShortScreen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const list = window.matchMedia(SHORT_SCREEN);
      list.addEventListener('change', listener);
      return () => {
        list.removeEventListener('change', listener);
      };
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(SHORT_SCREEN).matches,
    () => false,
  );
}

/** The built-in side-bar views (SIDEBAR_PANELS); a lane's side-bar panel adds its own id. */
type SidebarView = 'files' | 'search' | 'changes' | 'checkpoints' | (string & {});

function WideWorkspace({
  medium,
  action,
  onActionDone,
  renderHeader,
}: {
  readonly medium: boolean;
  readonly action: CodeAction | null;
  readonly onActionDone: () => void;
  readonly renderHeader: WorkspaceViewProps['renderHeader'];
}) {
  const t = useCopy();
  const workspace = useWorkspace();
  const { project, switches, terminals, tests, problems, backend, keys, agent } = workspace;
  const { api } = useServices();
  const [sidebar, setSidebar] = useState<SidebarView>('files');
  const [bottom, setBottom] = useState<BottomView>(switches.terminal ? 'terminal' : 'tests');
  // A tablet or a phone on its side (medium) starts with the chat open (the agent is what the person works with) and
  // the bottom panel closed, so the editor keeps a usable height; both are a button away (2026-11-26).
  const [panelOpen, setPanelOpen] = useState(!medium);
  const [assistantOpen, setAssistantOpen] = useState(true);
  const [goTo, setGoTo] = useState(false);
  const [settings, setSettings] = useState(false);
  const navigate = useNavigate();
  // Deleting the project leaves the workspace for the project list (./project-delete/useDeleteProject.ts).
  const deletion = useDeleteProject({ onDeleted: () => void navigate(paths.route('code')) });
  const [cursor, setCursor] = useState<{ readonly cursor: CodeCursor | null; readonly language: string | null }>({
    cursor: null,
    language: null,
  });
  // A slice: the workspace re-renders when the mode changes, never while a turn streams.
  const mode = useAgentSelector(agent, selectMode) ?? project.permissionMode;
  // Which harness answers (the chat's Harness menu reads the same answer): on Claude Code the mode has its own name.
  const sessionId = useAgentSelector(agent, selectSessionId);
  const runsOn = useQuery({
    queryKey: ['code', 'session-runs-on', sessionId ?? '', false],
    queryFn: ({ signal }) => api.getCodeSessionRunsOn(sessionId ?? '', { signal }),
    enabled: sessionId !== null && backend.toolHost === 'server',
    retry: false,
  });
  const modeLabel =
    runsOn.data?.engine.kind === 'claude-code' ? t(`code.agent.options.claudeModes.${mode}`) : undefined;
  const status = useQuery({
    queryKey: keys.status,
    queryFn: ({ signal }) => backend.gitStatus(signal),
    enabled: switches.git,
  });
  const hasBottom = switches.terminal || switches.tests || switches.languageServer;

  // Palette commands (`?do=`): the views they need open as the command arrives (during render, once per command),
  // then the effect starts the work and clears the param.
  const [seenAction, setSeenAction] = useState<CodeAction | null>(null);
  if (action !== seenAction) {
    setSeenAction(action);
    if (action === 'goto') setGoTo(true);
    if ((action === 'tests' && switches.tests) || (action === 'terminal' && switches.terminal)) {
      setPanelOpen(true);
      setBottom(action);
    }
  }
  const startAction = useEffectEvent((command: CodeAction) => {
    if (command === 'tests' && switches.tests) void tests.start();
    if (command === 'terminal' && switches.terminal) void terminals.open();
    onActionDone();
  });
  useEffect(() => {
    if (action !== null) startAction(action);
  }, [action]);

  const onCursor = useCallback((next: CodeCursor | null, language: string | null) => {
    setCursor({ cursor: next, language });
  }, []);

  const sidebarViews = panelTabs('sidebar', SIDEBAR_PANELS, workspace, t);

  // The chat's agent opens and closes panels when the conversation calls for it (`show_panel`, 2026-12-11):
  // one this project has, never one its switches turned off.
  const bottomOn = {
    terminal: switches.terminal,
    tests: switches.tests,
    output: switches.tests,
    problems: switches.languageServer,
  };
  usePanelRequests(agent, ({ panel, open }) => {
    if (panel === 'crew' || panel === 'plan') {
      if (sessionId === null) return;
      if (open) setAssistantOpen(true);
      openAgentSection(sessionId, open ? panel : CHAT_SECTION);
    } else if (panel in bottomOn) {
      if (!bottomOn[panel as keyof typeof bottomOn]) return;
      if (open) {
        setPanelOpen(true);
        setBottom(panel);
      } else if (bottom === panel) setPanelOpen(false);
    } else if (sidebarViews.some((tab) => tab.value === panel)) {
      if (open) setSidebar(panel);
      else if (sidebar === panel) setSidebar('files');
    }
  });

  const header = (
    <>
      <IconButton
        icon="search"
        label={t('code.commands.goToFile')}
        onClick={() => {
          setGoTo(true);
        }}
      />
      {hasBottom ? (
        <IconButton
          icon="terminal"
          label={panelOpen ? t('code.panel.hide') : t('code.panel.show')}
          pressed={panelOpen}
          onClick={() => {
            setPanelOpen((open) => !open);
          }}
        />
      ) : null}
      <IconButton
        icon="assistant"
        label={assistantOpen ? t('code.workspace.hideAgent') : t('code.workspace.showAgent')}
        pressed={assistantOpen}
        onClick={() => {
          setAssistantOpen((open) => !open);
        }}
      />
      <IconButton
        icon="settings"
        label={t('code.workspace.settings')}
        onClick={() => {
          setSettings(true);
        }}
      />
    </>
  );

  return (
    <>
      {renderHeader(header)}
      <div className={styles['workspace']}>
        <WorkspaceLayout
          label={t('code.workspace.label')}
          defaultSizes={medium && !resized ? MEDIUM_SIZES : rememberedSizes}
          onSizesChange={(sizes) => {
            rememberedSizes = sizes;
            resized = true;
          }}
          sidebar={
            // The caret, for side-bar panels that follow it ("Who wrote it", A2.30).
            <EditorCursorContext value={cursor.cursor}>
              <PanelTabs
                label={t('code.sidebar.label')}
                value={sidebar}
                tabs={sidebarViews}
                onChange={setSidebar}
                labels="hidden"
              />
            </EditorCursorContext>
          }
          editor={<EditorGroup onCursor={onCursor} />}
          panel={
            hasBottom && panelOpen ? (
              <BottomPanel
                panels={BOTTOM_PANELS}
                view={bottom}
                onViewChange={setBottom}
                onHide={() => {
                  setPanelOpen(false);
                }}
              />
            ) : null
          }
          assistant={assistantOpen ? <AgentPanel /> : null}
          statusBar={
            <StatusBar
              label={t('code.status.label')}
              {...(switches.git
                ? {
                    branch: status.data?.branch ?? project.branch,
                    onBranch: () => {
                      setSidebar('changes');
                    },
                  }
                : {})}
              {...(switches.languageServer
                ? {
                    problems: { errors: problems.errors, warnings: problems.warnings },
                    onProblems: () => {
                      setPanelOpen(true);
                      setBottom('problems');
                    },
                  }
                : {})}
              cursor={cursor.cursor}
              language={cursor.cursor === null ? null : codeLanguageLabel(cursor.language)}
              mode={mode}
              {...(modeLabel === undefined ? {} : { modeLabel })}
              onMode={() => {
                setAssistantOpen(true);
              }}
              items={[
                {
                  id: 'host',
                  label: backend.kind === 'local' ? t('code.status.local') : t('code.status.server'),
                  icon: backend.kind === 'local' ? 'folder' : 'connector',
                  align: 'end',
                },
              ]}
            />
          }
        />
      </div>
      <GoToFile open={goTo} onOpenChange={setGoTo} />
      {settings ? (
        <ProjectSettingsDialog
          project={project}
          onClose={() => {
            setSettings(false);
          }}
          onDelete={() => {
            setSettings(false);
            deletion.start(project);
          }}
        />
      ) : null}
    </>
  );
}
