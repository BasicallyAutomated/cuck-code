/**
 * The bottom panel: PanelTabs of Terminal (PTY sessions on the project's tool host), Tests (the latest run's suites),
 * Problems (the language server's diagnostics) and Output (the test runner's log), plus any lane's bottom panels, all
 * from the panel registry (../panels/registry.ts). Each built-in follows its switch (`code.terminal`, `code.tests`,
 * `code.languageServer`): a switched-off view has no tab.
 */
import { useMemo, type ReactNode } from 'react';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  Inline,
  OutputLog,
  PanelTabs,
  ProblemsList,
  SegmentedControl,
  Skeleton,
  Terminal,
  TestResults,
  Text,
  type ActionSpec,
} from '@cuckcode/ui';
import { formatCount } from '../../../app/shell/index.ts';
import { panelTabs, type CodePanel } from '../panels/registry.ts';
import { useWorkspace } from '../state/workspace.ts';
import styles from '../code.module.css';

/** The built-in views; a lane's bottom panel adds its own id. */
export type BuiltinBottomView = 'terminal' | 'tests' | 'problems' | 'output';
export type BottomView = BuiltinBottomView | (string & {});

export function BottomPanel({
  panels,
  view,
  onViewChange,
  onHide,
}: {
  /** The built-in bottom panels (`BOTTOM_PANELS`, ../panels/builtin.ts); the registry adds the lanes'. */
  readonly panels: readonly CodePanel[];
  readonly view: BottomView;
  readonly onViewChange: (view: BottomView) => void;
  readonly onHide?: () => void;
}) {
  const t = useCopy();
  const workspace = useWorkspace();
  const { switches, terminals, tests } = workspace;

  const views = panelTabs('bottom', panels, workspace, t);

  const actions = useMemo<ActionSpec[]>(() => {
    const list: ActionSpec[] = [];
    if (switches.terminal) {
      list.push({
        id: 'new-terminal',
        label: t('code.panel.newTerminal'),
        icon: 'plus',
        iconOnly: true,
        loading: terminals.opening,
        onSelect: () => {
          onViewChange('terminal');
          void terminals.open();
        },
      });
    }
    if (switches.tests) {
      const running = tests.run?.status === 'running';
      list.push({
        id: 'tests',
        label: running ? t('code.panel.stopTests') : t('code.panel.runTests'),
        icon: running ? 'stop' : 'run',
        iconOnly: true,
        loading: tests.starting,
        onSelect: () => {
          if (running) void tests.cancel();
          else {
            onViewChange('tests');
            void tests.start();
          }
        },
      });
    }
    if (onHide)
      list.push({ id: 'hide', label: t('code.panel.hide'), icon: 'minimize', iconOnly: true, onSelect: onHide });
    return list;
  }, [switches, terminals, tests, onHide, onViewChange, t]);

  if (views.length === 0) return null;
  const current = views.some((spec) => spec.value === view) ? view : (views[0]?.value ?? view);
  return (
    <PanelTabs label={t('code.panel.label')} value={current} tabs={views} onChange={onViewChange} actions={actions} />
  );
}

function Centered({ children }: { readonly children: ReactNode }) {
  return <div className={styles['center']}>{children}</div>;
}

export function TerminalView() {
  const t = useCopy();
  const { terminals } = useWorkspace();
  const active = terminals.terminals.find((terminal) => terminal.id === terminals.activeId) ?? null;
  if (terminals.error && terminals.terminals.length === 0) {
    return (
      <Centered>
        <ErrorState compact error={terminals.error} onRetry={() => void terminals.open()} />
      </Centered>
    );
  }
  if (active === null) {
    return (
      // A one-line hint and its action, not a large empty state in a working panel (A2.40, UI-SPEC § 10).
      <Centered>
        <Inline gap="2" align="center" wrap>
          <Text size="sm" tone="subtle">
            {t('code.panel.noTerminal.description')}
          </Text>
          <Button
            variant="ghost"
            size="sm"
            icon="plus"
            loading={terminals.opening}
            onClick={() => void terminals.open()}
          >
            {t('code.panel.newTerminal')}
          </Button>
        </Inline>
      </Centered>
    );
  }
  const number = (id: string): string => formatCount(terminals.terminals.findIndex((entry) => entry.id === id) + 1);
  const name = t('code.panel.terminalName', { number: number(active.id), shell: active.shell });
  return (
    <div className={styles['terminal']}>
      <Inline gap="2" align="center" wrap>
        {terminals.terminals.length > 1 ? (
          <SegmentedControl
            label={t('code.panel.terminals')}
            value={active.id}
            options={terminals.terminals.map((terminal) => ({
              value: terminal.id,
              label: t('code.panel.terminalTab', { number: number(terminal.id) }),
            }))}
            onChange={terminals.select}
          />
        ) : null}
        <IconButton
          icon="close"
          variant="ghost"
          size="sm"
          label={t('code.panel.closeTerminal', { name })}
          onClick={() => void terminals.close(active.id)}
        />
      </Inline>
      <div className={styles['fill']}>
        <Terminal
          key={active.id}
          label={name}
          source={active.output}
          initialOutput={active.scrollback()}
          onInput={(data) => {
            active.input(data);
          }}
          onResize={({ cols, rows }) => {
            active.resize(cols, rows);
          }}
        />
      </div>
    </div>
  );
}

export function TestsView() {
  const t = useCopy();
  const { tests, openFile } = useWorkspace();
  if (tests.error && tests.run === null) {
    return (
      <Centered>
        <ErrorState compact error={tests.error} onRetry={() => void tests.start()} />
      </Centered>
    );
  }
  if (tests.run === null) {
    return (
      <Centered>
        <EmptyState
          icon="test"
          title={t('code.panel.noTests.title')}
          description={t('code.panel.noTests.description')}
          action={
            <Button variant="secondary" icon="run" loading={tests.starting} onClick={() => void tests.start()}>
              {t('code.panel.runTests')}
            </Button>
          }
        />
      </Centered>
    );
  }
  return (
    <div className={styles['fill']}>
      <TestResults
        label={t('code.panel.testResults')}
        status={tests.run.status}
        summary={tests.run.summary}
        suites={tests.run.suites}
        onOpenLocation={(location) => {
          openFile(location.path, {
            line: location.line,
            ...(location.column === undefined ? {} : { column: location.column }),
          });
        }}
      />
    </div>
  );
}

/** Problems, opening a diagnostic's file at its place. */
export function ProblemsPanel() {
  const { openFile } = useWorkspace();
  return (
    <ProblemsView
      onOpen={(path, line, column) => {
        openFile(path, { line, column });
      }}
    />
  );
}

function ProblemsView({ onOpen }: { readonly onOpen: (path: string, line: number, column: number) => void }) {
  const t = useCopy();
  const { problems } = useWorkspace();
  switch (problems.status) {
    case 'off':
      return <Text tone="muted">{t('code.panel.problemsOff')}</Text>;
    case 'loading':
      return <Skeleton lines={3} />;
    case 'error':
      return problems.error ? (
        <ErrorState
          compact
          title={t('code.panel.problemsErrorTitle')}
          error={problems.error}
          onRetry={problems.retry}
        />
      ) : null;
    case 'ready':
      return problems.diagnostics.length === 0 ? (
        <Text tone="muted">{t('code.panel.noProblems')}</Text>
      ) : (
        <div className={styles['fill']}>
          <ProblemsList
            label={t('code.panel.problemsList')}
            diagnostics={problems.diagnostics}
            onOpen={(diagnostic) => {
              onOpen(diagnostic.path, diagnostic.range.start.line + 1, diagnostic.range.start.character + 1);
            }}
          />
        </div>
      );
  }
}

export function OutputView() {
  const t = useCopy();
  const { tests } = useWorkspace();
  if (tests.log === '') return <Text tone="muted">{t('code.panel.noOutput')}</Text>;
  return <OutputLog label={t('code.panel.outputLabel')} text={tests.log} streaming={tests.run?.status === 'running'} />;
}
