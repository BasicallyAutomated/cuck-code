/**
 * The "Coding editor" gallery section: CodePane holding an editable CodeEditor (TypeScript, a warning), a read-only
 * CodeEditor with wrapped lines (Python), DiffView over an edit with two hunks (one pending, one accepted), the same
 * edit as DiffHunks, HunkActions in its three states, and DiffStat. Sample code is catalog text (no braces: they are
 * the catalog's placeholder syntax), so the specimens show Python and brace-free TypeScript.
 */
import { useMemo, useState } from 'react';
import { t } from '../../../copy/index.ts';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  CodeEditor,
  CodePane,
  countDiffLines,
  DiffHunks,
  DiffStat,
  DiffView,
  HunkActions,
  Inline,
  Stack,
  type CodeEditorDiagnostic,
  type FileEditHunk,
  type HunkDecision,
} from '@cuckcode/ui';

const context = (line: string): string => ` ${line}`;
const removed = (line: string): string => `-${line}`;
const added = (line: string): string => `+${line}`;

/** The edit between the two catalog texts, as a file_edit part carries it (three lines of context). */
function sampleHunks(original: string, modified: string, decisions: readonly HunkDecision[]): FileEditHunk[] {
  const before = original.split('\n');
  const after = modified.split('\n');
  return [
    {
      index: 0,
      decision: decisions[0] ?? 'pending',
      oldStart: 2,
      oldLines: 10,
      newStart: 2,
      newLines: 9,
      lines: [
        ...before.slice(1, 4).map(context),
        ...before.slice(4, 8).map(removed),
        ...after.slice(4, 7).map(added),
        ...before.slice(8, 11).map(context),
      ],
    },
    {
      index: 1,
      decision: decisions[1] ?? 'pending',
      oldStart: 13,
      oldLines: 4,
      newStart: 12,
      newLines: 6,
      lines: [...before.slice(12, 15).map(context), ...after.slice(14, 16).map(added), context(before[15] ?? '')],
    },
  ];
}

export function CodingEditorSection() {
  const [code, setCode] = useState<string>(() => t('gallery.codingEditor.codeEditor.sample'));
  const original = t('gallery.codingEditor.diffView.original');
  const modified = t('gallery.codingEditor.diffView.modified');
  const [decisions, setDecisions] = useState<readonly HunkDecision[]>(['pending', 'accepted']);
  const hunks = useMemo(() => sampleHunks(original, modified, decisions), [original, modified, decisions]);
  const decide = (index: number, decision: Exclude<HunkDecision, 'pending'>): void => {
    setDecisions((current) => current.map((value, at) => (at === index ? decision : value)));
  };
  const diagnostics = useMemo<readonly CodeEditorDiagnostic[]>(
    () => [
      {
        range: { start: { line: 2, character: 2 }, end: { line: 2, character: 60 } },
        severity: 'warning',
        message: t('gallery.codingEditor.codeEditor.diagnostic'),
        source: 'eslint',
        code: 'prefer-template',
      },
    ],
    [],
  );
  const stat = countDiffLines(hunks);

  return (
    <GallerySection name="coding-editor" title={t('gallery.codingEditor.title')}>
      <Stack gap="6">
        <Specimen caption={t('gallery.codingEditor.codePane.caption')}>
          <CodePane
            title={t('gallery.codingEditor.codePane.path')}
            mono
            icon="fileCode"
            height="auto"
            meta={[{ id: 'language', label: t('ui.code.editor.language.typescript') }]}
          >
            <CodeEditor
              label={t('gallery.codingEditor.codeEditor.label')}
              value={code}
              onChange={setCode}
              documentKey="src/format.ts"
              language="typescript"
              diagnostics={diagnostics}
              height="auto"
              maxLines={8}
            />
          </CodePane>
        </Specimen>
        <Specimen caption={t('gallery.codingEditor.codeEditor.caption')}>
          <CodeEditor
            label={t('gallery.codingEditor.codeEditor.readOnlyLabel')}
            value={modified}
            language="python"
            readOnly
            lineWrapping
            height="auto"
            maxLines={6}
          />
        </Specimen>
        <Specimen caption={t('gallery.codingEditor.diffView.caption')}>
          <DiffView
            label={t('gallery.codingEditor.diffView.label')}
            original={original}
            modified={modified}
            language="python"
            hunks={hunks}
            onHunkDecision={decide}
            collapseUnchanged={false}
            height="auto"
            maxLines={14}
          />
        </Specimen>
        <Specimen caption={t('gallery.codingEditor.diffHunks.caption')}>
          <DiffHunks label={t('gallery.codingEditor.diffHunks.label')} hunks={hunks} onHunkDecision={decide} />
        </Specimen>
        <Specimen caption={t('gallery.codingEditor.hunkActions.caption')}>
          <Inline gap="4" wrap>
            <HunkActions
              hunkLabel={t('ui.code.diff.hunkRange.other', { start: '5', end: '7' })}
              decision="pending"
              onDecision={() => undefined}
            />
            <HunkActions hunkLabel={t('ui.code.diff.hunkRange.one', { start: '15' })} decision="accepted" />
            <HunkActions hunkLabel={t('ui.code.diff.hunkRange.one', { start: '20' })} decision="rejected" />
          </Inline>
        </Specimen>
        <Specimen caption={t('gallery.codingEditor.diffStat.caption')}>
          <DiffStat added={stat.added} removed={stat.removed} />
        </Specimen>
        {/* @gen:specimens:coding-editor */}
      </Stack>
    </GallerySection>
  );
}
