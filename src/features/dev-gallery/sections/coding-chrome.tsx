/**
 * The "Coding chrome" gallery section: the coding workspace's frame — EditorTabs (closable, unsaved, a changed file,
 * two files of one name; an overflowing strip with its menu; tabs that cannot close), PanelTabs (counts, actions),
 * StatusBar (every built-in item as buttons; text only), PermissionModeBadge (each mode) and ChatStrip (running,
 * waiting and new chats, the open one, the control past the row).
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useState } from 'react';
import type { PermissionMode } from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  ChatStrip,
  EditorTabs,
  Inline,
  PanelTabs,
  PermissionModeBadge,
  Stack,
  StatusBar,
  Text,
  type ChatStripItem,
  type EditorTab,
  type PanelTabSpec,
} from '@cuckcode/ui';

const noop = (): void => undefined;

const CHAT_STRIP: readonly ChatStripItem[] = [
  {
    id: 'fix',
    label: t('gallery.codingChrome.chatStrip.fix'),
    to: '#fix',
    context: t('gallery.codingChrome.chatStrip.project'),
    state: 'running',
    description: t('gallery.codingChrome.chatStrip.fixDescription'),
  },
  {
    id: 'deps',
    label: t('gallery.codingChrome.chatStrip.deps'),
    to: '#deps',
    context: t('gallery.codingChrome.chatStrip.project'),
    state: 'waiting',
    description: t('gallery.codingChrome.chatStrip.depsDescription'),
  },
  {
    id: 'trip',
    label: t('gallery.codingChrome.chatStrip.trip'),
    to: '#trip',
    context: t('gallery.codingChrome.chatStrip.chat'),
    unseen: true,
    description: t('gallery.codingChrome.chatStrip.tripDescription'),
  },
  {
    id: 'start',
    label: t('gallery.codingChrome.chatStrip.start'),
    to: '#start',
    context: t('gallery.codingChrome.chatStrip.project'),
    description: t('gallery.codingChrome.chatStrip.startDescription'),
  },
];

const OPEN_FILES: readonly EditorTab[] = [
  {
    id: 'src/math.ts',
    title: t('gallery.codingChrome.editorTabs.math'),
    description: t('gallery.codingChrome.editorTabs.mathPath'),
    icon: 'fileCode',
    git: 'modified',
  },
  {
    id: 'src/format.ts',
    title: t('gallery.codingChrome.editorTabs.format'),
    description: t('gallery.codingChrome.editorTabs.formatPath'),
    icon: 'fileCode',
    dirty: true,
  },
  {
    id: 'src/index.ts',
    title: t('gallery.codingChrome.editorTabs.index'),
    description: t('gallery.codingChrome.editorTabs.srcIndexPath'),
    icon: 'fileCode',
  },
  {
    id: 'test/index.ts',
    title: t('gallery.codingChrome.editorTabs.index'),
    description: t('gallery.codingChrome.editorTabs.testIndexPath'),
    icon: 'fileCode',
    git: 'untracked',
  },
  { id: 'README.md', title: t('gallery.codingChrome.editorTabs.readme'), icon: 'document' },
];

/** Enough tabs (one with a long name) that the strip overflows at every gallery width. */
const MANY_FILES: readonly EditorTab[] = [
  ...OPEN_FILES,
  { id: 'package.json', title: t('gallery.codingChrome.editorTabs.config'), icon: 'fileData' },
  {
    id: 'test/long.test.ts',
    title: t('gallery.codingChrome.editorTabs.longName'),
    description: t('gallery.codingChrome.editorTabs.longNamePath'),
    icon: 'fileCode',
    dirty: true,
  },
  ...OPEN_FILES.map((tab) => ({ ...tab, id: `copy/${tab.id}` })),
];

function EditorTabsSpecimen({ initial }: { readonly initial: readonly EditorTab[] }) {
  const [tabs, setTabs] = useState(initial);
  const [active, setActive] = useState<string | null>(initial[0]?.id ?? null);
  const close = (id: string): void => {
    const index = tabs.findIndex((tab) => tab.id === id);
    const rest = tabs.filter((tab) => tab.id !== id);
    setTabs(rest);
    if (id === active) setActive((rest[index] ?? rest[index - 1])?.id ?? null);
  };
  const path = tabs.find((tab) => tab.id === active)?.description ?? active ?? '';
  return (
    <EditorTabs
      label={t('gallery.codingChrome.editorTabs.label')}
      tabs={tabs}
      activeId={active}
      onSelect={setActive}
      onClose={close}
    >
      <Text as="p" size="sm" tone="muted">
        {t('gallery.codingChrome.editorTabs.panel', { path })}
      </Text>
    </EditorTabs>
  );
}

type PanelView = 'terminal' | 'problems' | 'output' | 'tests';

function PanelTabsSpecimen() {
  const [view, setView] = useState<PanelView>('problems');
  const body = (name: string) => (
    <Text as="p" size="sm" tone="muted">
      {t('gallery.codingChrome.panelTabs.body', { view: name })}
    </Text>
  );
  const tabs: readonly PanelTabSpec<PanelView>[] = [
    {
      value: 'terminal',
      label: t('gallery.codingChrome.panelTabs.terminal'),
      icon: 'terminal',
      panel: body(t('gallery.codingChrome.panelTabs.terminal')),
    },
    {
      value: 'problems',
      label: t('gallery.codingChrome.panelTabs.problems'),
      icon: 'warning',
      count: 3,
      countDescription: t('gallery.codingChrome.panelTabs.problemsCount'),
      panel: body(t('gallery.codingChrome.panelTabs.problems')),
    },
    {
      value: 'output',
      label: t('gallery.codingChrome.panelTabs.output'),
      icon: 'document',
      panel: body(t('gallery.codingChrome.panelTabs.output')),
    },
    {
      value: 'tests',
      label: t('gallery.codingChrome.panelTabs.tests'),
      icon: 'test',
      count: 1,
      countDescription: t('gallery.codingChrome.panelTabs.testsCount'),
      panel: body(t('gallery.codingChrome.panelTabs.tests')),
    },
  ];
  return (
    <PanelTabs
      label={t('gallery.codingChrome.panelTabs.label')}
      value={view}
      tabs={tabs}
      onChange={setView}
      actions={[
        {
          id: 'maximize',
          label: t('gallery.codingChrome.panelTabs.maximize'),
          icon: 'maximize',
          iconOnly: true,
          onSelect: noop,
        },
        {
          id: 'close',
          label: t('gallery.codingChrome.panelTabs.close'),
          icon: 'close',
          iconOnly: true,
          onSelect: noop,
        },
      ]}
    />
  );
}

const MODES: readonly PermissionMode[] = ['ask', 'acceptEdits', 'plan', 'bypass'];

export function CodingChromeSection() {
  return (
    <GallerySection name="coding-chrome" title={t('gallery.codingChrome.title')}>
      <Stack gap="6">
        <Specimen caption={t('gallery.codingChrome.editorTabs.caption')}>
          <EditorTabsSpecimen initial={OPEN_FILES} />
        </Specimen>
        <Specimen caption={t('gallery.codingChrome.editorTabs.overflowCaption')}>
          <EditorTabsSpecimen initial={MANY_FILES} />
        </Specimen>
        <Specimen caption={t('gallery.codingChrome.editorTabs.fixedCaption')}>
          <EditorTabs
            label={t('gallery.codingChrome.editorTabs.label')}
            tabs={OPEN_FILES.slice(0, 2)}
            activeId="src/format.ts"
            onSelect={noop}
          >
            <Text as="p" size="sm" tone="muted">
              {t('gallery.codingChrome.editorTabs.panel', { path: t('gallery.codingChrome.editorTabs.formatPath') })}
            </Text>
          </EditorTabs>
        </Specimen>
        <Specimen caption={t('gallery.codingChrome.panelTabs.caption')}>
          <PanelTabsSpecimen />
        </Specimen>
        <Specimen caption={t('gallery.codingChrome.statusBar.caption')}>
          <StatusBar
            label={t('gallery.codingChrome.statusBar.label')}
            branch={t('gallery.codingChrome.statusBar.branch')}
            onBranch={noop}
            problems={{ errors: 2, warnings: 1 }}
            onProblems={noop}
            cursor={{ line: 12, column: 4, selected: 0 }}
            language={t('gallery.codingChrome.statusBar.language')}
            onLanguage={noop}
            mode="ask"
            onMode={noop}
            items={[
              {
                id: 'indent',
                label: t('gallery.codingChrome.statusBar.indent'),
                description: t('gallery.codingChrome.statusBar.indentDescription'),
                align: 'end',
                onSelect: noop,
              },
            ]}
          />
        </Specimen>
        <Specimen caption={t('gallery.codingChrome.statusBar.plainCaption')}>
          <StatusBar
            label={t('gallery.codingChrome.statusBar.label')}
            branch={null}
            problems={{ errors: 0, warnings: 0 }}
            cursor={{ line: 128, column: 17, selected: 42 }}
            language={t('gallery.codingChrome.statusBar.language')}
            mode="bypass"
            items={[{ id: 'encoding', label: t('gallery.codingChrome.statusBar.encoding'), align: 'end' }]}
          />
        </Specimen>
        <Specimen caption={t('gallery.codingChrome.permissionModeBadge.caption')}>
          <Inline gap="2" wrap>
            {MODES.map((mode) => (
              <PermissionModeBadge key={mode} mode={mode} />
            ))}
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.codingChrome.chatStrip.caption')}>
          <ChatStrip
            label={t('gallery.codingChrome.chatStrip.label')}
            currentId="start"
            items={CHAT_STRIP}
            more={{ label: t('gallery.codingChrome.chatStrip.more'), onPress: noop }}
          />
        </Specimen>
        {/* @gen:specimens:coding-chrome */}
      </Stack>
    </GallerySection>
  );
}
