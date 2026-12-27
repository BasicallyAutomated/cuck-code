/**
 * The "Coding files" gallery section: the coding workspace's trees and lists — FileTree (git decorations, a folder
 * listed on first expand, one still loading, rename in place, a context menu), FileLabel, GitStatusBadge,
 * SeverityMark, SearchResults, ProblemsList, TestResults (suites, and failures only), TestSummaryLine, and the
 * VirtualTree under them all with 5,000 rows.
 * Specimens go above the anchor; pnpm component:remove deletes the section again with its last specimen.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CodeDiagnostic,
  CodeSearchMatch,
  GitFileState,
  TestFailureSummary,
  TestSuite,
  TestSummary,
} from '../../../api/contract/index.ts';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  FileLabel,
  FileTree,
  GitStatusBadge,
  Grid,
  Inline,
  ProblemsList,
  SearchResults,
  SeverityMark,
  Stack,
  TestResults,
  TestSummaryLine,
  Text,
  VirtualTree,
  type FileTreeEntry,
  type MenuItemSpec,
} from '@cuckcode/ui';
import styles from './coding-files.module.css';

const noop = (): void => undefined;

/** A file entry under `dir` ('' at the root). */
function file(dir: string, name: string, git: GitFileState | null = null): FileTreeEntry {
  return { name, path: dir === '' ? name : `${dir}/${name}`, kind: 'file', git };
}

function folder(dir: string, name: string, children?: readonly FileTreeEntry[]): FileTreeEntry {
  const path = dir === '' ? name : `${dir}/${name}`;
  return { name, path, kind: 'dir', git: null, ...(children === undefined ? {} : { children }) };
}

function sampleEntries(): readonly FileTreeEntry[] {
  const src = t('gallery.codingFiles.fileTree.src');
  const test = t('gallery.codingFiles.fileTree.test');
  return [
    folder('', src, [
      folder(src, t('gallery.codingFiles.fileTree.utils')),
      folder(src, t('gallery.codingFiles.fileTree.vendor')),
      file(src, t('gallery.codingFiles.fileTree.format')),
      file(src, t('gallery.codingFiles.fileTree.index')),
      file(src, t('gallery.codingFiles.fileTree.old'), 'deleted'),
      file(src, t('gallery.codingFiles.fileTree.math'), 'modified'),
    ]),
    folder('', test, [file(test, t('gallery.codingFiles.fileTree.mathTest'), 'untracked')]),
    file('', t('gallery.codingFiles.fileTree.env')),
    { ...file('', t('gallery.codingFiles.fileTree.home')), kind: 'symlink', outsideRoot: true },
    file('', t('gallery.codingFiles.fileTree.logo'), 'added'),
    file('', t('gallery.codingFiles.fileTree.packageJson'), 'conflicted'),
    file('', t('gallery.codingFiles.fileTree.readme'), 'renamed'),
  ];
}

/** Replaces the entry at `path` (anywhere in the tree). */
function updateEntry(
  entries: readonly FileTreeEntry[],
  path: string,
  update: (entry: FileTreeEntry) => FileTreeEntry,
): readonly FileTreeEntry[] {
  return entries.map((entry) => {
    if (entry.path === path) return update(entry);
    if (entry.children === undefined) return entry;
    return { ...entry, children: updateEntry(entry.children, path, update) };
  });
}

/** How long the sample "lists" a folder (the loading row shows meanwhile). */
const LIST_DELAY_MS = 700;

function FileTreeSpecimen() {
  const src = t('gallery.codingFiles.fileTree.src');
  const vendor = `${src}/${t('gallery.codingFiles.fileTree.vendor')}`;
  const [entries, setEntries] = useState(sampleEntries);
  const [selected, setSelected] = useState<string | null>(`${src}/${t('gallery.codingFiles.fileTree.math')}`);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(
    () => () => {
      for (const timer of timers.current) clearTimeout(timer);
    },
    [],
  );
  const onLoadChildren = useCallback(
    (entry: FileTreeEntry) => {
      // The vendor folder never answers: it shows the loading row.
      if (entry.path === vendor) return;
      timers.current.push(
        setTimeout(() => {
          setEntries((current) =>
            updateEntry(current, entry.path, (dir) => ({
              ...dir,
              children: [
                file(dir.path, t('gallery.codingFiles.fileTree.dates')),
                file(dir.path, t('gallery.codingFiles.fileTree.strings'), 'modified'),
              ],
            })),
          );
        }, LIST_DELAY_MS),
      );
    },
    [vendor],
  );
  const menuItems = useCallback(
    (entry: FileTreeEntry, actions: { readonly startRename: () => void }): readonly MenuItemSpec[] => [
      {
        id: 'rename',
        label: t('gallery.codingFiles.fileTree.menuRename'),
        icon: 'edit',
        onSelect: actions.startRename,
      },
      { id: 'copy', label: t('gallery.codingFiles.fileTree.menuCopyPath'), icon: 'copy', onSelect: noop },
      {
        id: 'delete',
        label: t('gallery.codingFiles.fileTree.menuDelete'),
        icon: 'trash',
        danger: true,
        onSelect: noop,
        disabled: entry.kind === 'dir',
      },
    ],
    [],
  );
  return (
    <div className={styles['frame']}>
      <FileTree
        label={t('gallery.codingFiles.fileTree.label')}
        entries={entries}
        selectedPath={selected}
        onOpen={(entry) => {
          setSelected(entry.path);
        }}
        defaultExpandedPaths={[src, vendor]}
        onLoadChildren={onLoadChildren}
        onRename={(entry, name) => {
          setEntries((current) => updateEntry(current, entry.path, (renamed) => ({ ...renamed, name })));
        }}
        menuItems={menuItems}
      />
    </div>
  );
}

const DECORATED: readonly GitFileState[] = [
  'modified',
  'added',
  'deleted',
  'renamed',
  'copied',
  'untracked',
  'conflicted',
];

const sampleMatches = (): readonly CodeSearchMatch[] => {
  const format = t('gallery.codingFiles.searchResults.formatPath');
  const index = t('gallery.codingFiles.searchResults.indexPath');
  const test = t('gallery.codingFiles.searchResults.testPath');
  return [
    { path: format, line: 3, column: 17, text: t('gallery.codingFiles.searchResults.line1') },
    { path: format, line: 9, column: 10, text: t('gallery.codingFiles.searchResults.line2') },
    { path: index, line: 1, column: 10, text: t('gallery.codingFiles.searchResults.line3') },
    { path: test, line: 1, column: 10, text: t('gallery.codingFiles.searchResults.line4') },
    { path: test, line: 4, column: 11, text: t('gallery.codingFiles.searchResults.line5') },
  ];
};

const sampleDiagnostics = (): readonly CodeDiagnostic[] => {
  const math = t('gallery.codingFiles.problemsList.mathPath');
  const format = t('gallery.codingFiles.problemsList.formatPath');
  const at = (line: number, character: number, length: number) => ({
    start: { line, character },
    end: { line, character: character + length },
  });
  return [
    {
      path: format,
      range: at(4, 6, 5),
      severity: 'warning',
      message: t('gallery.codingFiles.problemsList.prefer'),
      source: 'eslint',
      code: 'prefer-const',
    },
    {
      path: format,
      range: at(8, 2, 3),
      severity: 'hint',
      message: t('gallery.codingFiles.problemsList.hint'),
      source: 'typescript',
      code: null,
    },
    {
      path: math,
      range: at(2, 9, 3),
      severity: 'warning',
      message: t('gallery.codingFiles.problemsList.unused'),
      source: 'typescript',
      code: '6133',
    },
    {
      path: math,
      range: at(11, 9, 6),
      severity: 'error',
      message: t('gallery.codingFiles.problemsList.typeError'),
      source: 'typescript',
      code: '2322',
    },
  ];
};

const sampleSuites = (): readonly TestSuite[] => {
  const mathFile = t('gallery.codingFiles.testResults.mathFile');
  const formatFile = t('gallery.codingFiles.testResults.formatFile');
  const name = (suite: string, test: string): string => `${suite} › ${test}`;
  const math = t('gallery.codingFiles.testResults.mathSuite');
  const format = t('gallery.codingFiles.testResults.formatSuite');
  return [
    {
      name: math,
      file: mathFile,
      cases: [
        {
          name: t('gallery.codingFiles.testResults.adds'),
          fullName: name(math, t('gallery.codingFiles.testResults.adds')),
          status: 'failed',
          durationMs: 4,
          file: mathFile,
          failure: {
            message: t('gallery.codingFiles.testResults.failure'),
            location: { path: mathFile, line: 7, column: 22 },
          },
        },
        {
          name: t('gallery.codingFiles.testResults.subtracts'),
          fullName: name(math, t('gallery.codingFiles.testResults.subtracts')),
          status: 'passed',
          durationMs: 1,
        },
        {
          name: t('gallery.codingFiles.testResults.divides'),
          fullName: name(math, t('gallery.codingFiles.testResults.divides')),
          status: 'skipped',
          durationMs: 0,
        },
      ],
    },
    {
      name: format,
      file: formatFile,
      cases: [
        {
          name: t('gallery.codingFiles.testResults.seconds'),
          fullName: name(format, t('gallery.codingFiles.testResults.seconds')),
          status: 'passed',
          durationMs: 2,
        },
        {
          name: t('gallery.codingFiles.testResults.hours'),
          fullName: name(format, t('gallery.codingFiles.testResults.hours')),
          status: 'todo',
          durationMs: 0,
        },
      ],
    },
  ];
};

const FAILED_SUMMARY: TestSummary = { total: 5, passed: 2, failed: 1, skipped: 2, durationMs: 1240 };
const PASSED_SUMMARY: TestSummary = { total: 12, passed: 12, failed: 0, skipped: 0, durationMs: 860 };
const RUNNING_SUMMARY: TestSummary = { total: 3, passed: 3, failed: 0, skipped: 0, durationMs: 0 };

const sampleFailures = (): readonly TestFailureSummary[] => [
  {
    fullName: t('gallery.codingFiles.testResults.fullName'),
    message: t('gallery.codingFiles.testResults.failure'),
    path: t('gallery.codingFiles.testResults.mathFile'),
    line: 7,
  },
];

/** The VirtualTree sample: 50 groups of 99 items (5,000 rows with the groups open). */
interface SampleNode {
  readonly id: string;
  readonly label: string;
  readonly children?: readonly SampleNode[];
}

const GROUPS = 50;
const ITEMS_PER_GROUP = 99;

function sampleTree(): readonly SampleNode[] {
  return Array.from({ length: GROUPS }, (_, g) => ({
    id: `g${String(g + 1)}`,
    label: t('gallery.codingFiles.virtualTree.group', { n: String(g + 1) }),
    children: Array.from({ length: ITEMS_PER_GROUP }, (__, i) => ({
      id: `g${String(g + 1)}i${String(i + 1)}`,
      label: t('gallery.codingFiles.virtualTree.item', { group: String(g + 1), n: String(i + 1) }),
    })),
  }));
}

const nodeId = (node: SampleNode): string => node.id;
const nodeLabel = (node: SampleNode): string => node.label;
const nodeChildren = (node: SampleNode): readonly SampleNode[] | undefined => node.children;
const renderNode = (node: SampleNode) => <Text size="sm">{node.label}</Text>;

function VirtualTreeSpecimen() {
  const roots = useMemo(() => sampleTree(), []);
  const [selected, setSelected] = useState<string | null>(null);
  const allOpen = useMemo(() => roots.map((node) => node.id), [roots]);
  return (
    <div className={styles['frame-short']}>
      <VirtualTree<SampleNode>
        label={t('gallery.codingFiles.virtualTree.label')}
        roots={roots}
        getId={nodeId}
        getLabel={nodeLabel}
        getChildren={nodeChildren}
        renderItem={renderNode}
        selectedId={selected}
        onSelect={(node) => {
          setSelected(node.id);
        }}
        defaultExpandedIds={allOpen}
      />
    </div>
  );
}

export function CodingFilesSection() {
  const matches = useMemo(() => sampleMatches(), []);
  const diagnostics = useMemo(() => sampleDiagnostics(), []);
  const suites = useMemo(() => sampleSuites(), []);
  const failures = useMemo(() => sampleFailures(), []);
  return (
    <GallerySection name="coding-files" title={t('gallery.codingFiles.title')}>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.codingFiles.fileTree.caption')}>
          <FileTreeSpecimen />
        </Specimen>
        <Specimen caption={t('gallery.codingFiles.virtualTree.caption')}>
          <VirtualTreeSpecimen />
        </Specimen>
        <Specimen caption={t('gallery.codingFiles.searchResults.caption')}>
          <div className={styles['frame']}>
            <SearchResults
              label={t('gallery.codingFiles.searchResults.label')}
              matches={matches}
              query={t('gallery.codingFiles.searchResults.query')}
              onOpen={noop}
              truncated
            />
          </div>
        </Specimen>
        <Specimen caption={t('gallery.codingFiles.problemsList.caption')}>
          <div className={styles['frame']}>
            <ProblemsList label={t('gallery.codingFiles.problemsList.label')} diagnostics={diagnostics} onOpen={noop} />
          </div>
        </Specimen>
        <Specimen caption={t('gallery.codingFiles.testResults.caption')}>
          <div className={styles['frame']}>
            <TestResults
              label={t('gallery.codingFiles.testResults.label')}
              status="failed"
              summary={FAILED_SUMMARY}
              suites={suites}
              onOpenLocation={noop}
            />
          </div>
        </Specimen>
        <Specimen caption={t('gallery.codingFiles.testResults.failuresCaption')}>
          <TestResults
            label={t('gallery.codingFiles.testResults.failuresLabel')}
            status="failed"
            summary={FAILED_SUMMARY}
            failures={failures}
            onOpenLocation={noop}
          />
        </Specimen>
      </Grid>
      <Grid gap="6" minColumn="md">
        <Specimen caption={t('gallery.codingFiles.fileLabel.caption')}>
          <Stack gap="2">
            <FileLabel path={t('gallery.codingFiles.fileLabel.math')} git="modified" />
            <FileLabel path={t('gallery.codingFiles.fileLabel.readme')} git="added" />
            <div className={styles['narrow']}>
              <FileLabel path={t('gallery.codingFiles.fileLabel.long')} git="untracked" />
            </div>
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.codingFiles.testSummaryLine.caption')}>
          <Stack gap="2">
            <TestSummaryLine status="passed" summary={PASSED_SUMMARY} />
            <TestSummaryLine status="failed" summary={FAILED_SUMMARY} />
            <TestSummaryLine status="running" summary={RUNNING_SUMMARY} />
          </Stack>
        </Specimen>
        <Specimen caption={t('gallery.codingFiles.gitStatusBadge.caption')}>
          <Inline gap="3" wrap>
            {DECORATED.map((state) => (
              <GitStatusBadge key={state} state={state} />
            ))}
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.codingFiles.severityMark.caption')}>
          <Stack gap="2">
            <Inline gap="4" wrap>
              <SeverityMark severity="error" />
              <SeverityMark severity="warning" />
              <SeverityMark severity="info" />
              <SeverityMark severity="hint" />
            </Inline>
            <Inline gap="4" wrap>
              <SeverityMark severity="error" showLabel={false} />
              <SeverityMark severity="warning" showLabel={false} />
              <SeverityMark severity="info" showLabel={false} />
              <SeverityMark severity="hint" showLabel={false} />
            </Inline>
          </Stack>
        </Specimen>
      </Grid>
      {/* @gen:specimens:coding-files */}
    </GallerySection>
  );
}
