/**
 * The editor group: EditorTabs over the active tab's view, inside a CodePane. A file tab is a CodeEditor on the
 * document model (`useCodeDocument`: Mod+S saves, a conflict asks which version to keep), with the language
 * server's diagnostics as lint markers, its hover text and go-to-definition. An agent-edit tab is the edit in a
 * DiffView with Accept/Reject per hunk (the same `AgentPartAction` the chat card sends); a change tab is a
 * working-tree change in a read-only DiffView.
 */
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { CodeDiagnostic, FileEditPart } from '../../../api/contract/index.ts';
import { toApiErrorBody } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Button,
  Callout,
  CodeEditor,
  CodePane,
  DiffView,
  EditorTabs,
  EmptyState,
  ErrorState,
  IconButton,
  Inline,
  Skeleton,
  Stack,
  Text,
  fileIconName,
  fileViewerFor,
  languageForPath,
  useConfirm,
  useToast,
  type CodeCursor,
  type CodeEditorHandle,
  type EditorTab,
} from '@cuckcode/ui';
import { agentParts } from '../state/agent.ts';
import { changeVersions, editVersions } from '../state/diff.ts';
import { isDirty } from '../state/documents.ts';
import {
  selectBusyIds,
  selectMessages,
  useAgentSelector,
  useCodeDocument,
  useWorkspace,
  type EditorEntry,
} from '../state/workspace.ts';
import styles from '../code.module.css';

// The viewers (and the 3D engine behind them) load the first time a file that is not text opens.
const FilePreview = lazy(() => import('./viewers/FilePreview.tsx').then((module) => ({ default: module.FilePreview })));
// The live preview loads the first time a page is previewed.
const LivePreview = lazy(() => import('./preview/LivePreview.tsx').then((module) => ({ default: module.LivePreview })));

const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export function EditorGroup({
  onCursor,
}: {
  readonly onCursor?: (cursor: CodeCursor | null, language: string | null) => void;
}) {
  const t = useCopy();
  const { editor, documents } = useWorkspace();
  const confirm = useConfirm();
  const active = editor.entries.find((entry) => entry.id === editor.activeId) ?? null;

  const tabs: readonly EditorTab[] = editor.entries.map((entry) => ({
    id: entry.id,
    title:
      entry.kind === 'file'
        ? nameOf(entry.path)
        : entry.kind === 'edit'
          ? t('code.editor.review', { path: nameOf(entry.path) })
          : entry.kind === 'preview'
            ? t('code.livePreview.tab', { path: nameOf(entry.path) })
            : t('code.editor.changes', { path: nameOf(entry.path) }),
    description: entry.path,
    icon: entry.kind === 'file' ? fileIconName(entry.path) : entry.kind === 'preview' ? 'viewing' : 'diff',
    dirty: entry.kind === 'file' && isDirty(documents.get(entry.path)),
  }));

  useEffect(() => {
    if (active?.kind !== 'file') onCursor?.(null, null);
  }, [active, onCursor]);

  const close = async (id: string): Promise<void> => {
    const entry = editor.entries.find((candidate) => candidate.id === id);
    if (entry?.kind === 'file' && isDirty(documents.get(entry.path))) {
      const discard = await confirm({
        title: t('code.editor.discard.title', { path: entry.path }),
        description: t('code.editor.discard.description'),
        confirmLabel: t('code.editor.discard.confirm'),
        tone: 'danger',
      });
      if (!discard) return;
    }
    editor.close(id);
  };

  return (
    <CodePane title={active?.path ?? t('code.editor.tabs')} mono={active !== null} icon="fileCode">
      {editor.entries.length === 0 ? (
        // A one-line hint, not a large empty state in a working panel (A2.40, UI-SPEC § 10).
        <div className={styles['center']}>
          <Text size="sm" tone="subtle">
            {t('code.editor.empty.description')}
          </Text>
        </div>
      ) : (
        <EditorTabs
          label={t('code.editor.tabs')}
          tabs={tabs}
          activeId={editor.activeId}
          onSelect={editor.select}
          onClose={(id) => {
            void close(id);
          }}
        >
          {active === null ? null : <EditorEntryView key={active.id} entry={active} onCursor={onCursor} />}
        </EditorTabs>
      )}
    </CodePane>
  );
}

/** One editor entry's view (the phone's review views show it alone, a file read-only). */
export function EditorEntryView({
  entry,
  onCursor,
  readOnly = false,
}: {
  readonly entry: EditorEntry;
  readonly onCursor?: ((cursor: CodeCursor | null, language: string | null) => void) | undefined;
  readonly readOnly?: boolean;
}) {
  switch (entry.kind) {
    case 'file':
      return <FileEditor path={entry.path} onCursor={onCursor} readOnly={readOnly} />;
    case 'edit':
      return <EditReview path={entry.path} partId={entry.partId} />;
    case 'change':
      return <ChangeReview path={entry.path} />;
    case 'preview':
      return (
        <Suspense fallback={<Skeleton lines={6} />}>
          <LivePreview path={entry.path} />
        </Suspense>
      );
  }
}

/** A file in the editor: the document model's text, saved with Mod+S. */
export function FileEditor({
  path,
  readOnly = false,
  onCursor,
}: {
  readonly path: string;
  readonly readOnly?: boolean;
  readonly onCursor?: ((cursor: CodeCursor | null, language: string | null) => void) | undefined;
}) {
  const t = useCopy();
  const toast = useToast();
  const { documents, problems, backend, editor, openFile } = useWorkspace();
  const document = useCodeDocument(documents, path);
  const handle = useRef<CodeEditorHandle>(null);
  // The file whose source the person chose to see instead of its preview (a text file that has a viewer).
  const [sourceOf, setSourceOf] = useState<string | null>(null);
  const language = languageForPath(path);
  const diagnostics = useMemo(
    () => problems.diagnostics.filter((diagnostic: CodeDiagnostic) => diagnostic.path === path),
    [problems.diagnostics, path],
  );

  useEffect(() => {
    documents.open(path);
  }, [documents, path]);

  const reveal = editor.reveal;
  const ready = document?.status === 'ready';
  useEffect(() => {
    if (!ready || reveal?.path !== path) return;
    handle.current?.revealLine(reveal.line, reveal.column);
  }, [ready, reveal, path]);

  if (document === undefined || document.status === 'loading') {
    return (
      <div className={styles['pad']} aria-busy="true">
        <Skeleton lines={8} />
      </div>
    );
  }
  if (document.status === 'error' && document.error) {
    return (
      <div className={styles['pad']}>
        <ErrorState
          compact
          error={document.error}
          title={t('code.editor.loadErrorTitle')}
          onRetry={() => {
            void documents.reload(path);
          }}
        />
      </div>
    );
  }
  // A file with a viewer of its own (a picture, a 3D model) opens in it even when it is text underneath (an SVG,
  // an OBJ); "Open as text anyway" there, and Show preview in the editor, switch between the two.
  const viewable = fileViewerFor(path).kind !== 'other';
  const previewing = document.binary || (viewable && sourceOf !== path);
  if (previewing) {
    return (
      <Suspense
        fallback={
          <div className={styles['pad']} aria-busy="true">
            <Skeleton lines={8} />
          </div>
        }
      >
        <FilePreview
          path={path}
          size={document.size}
          {...(document.binary
            ? {}
            : {
                onOpenAsText: () => {
                  setSourceOf(path);
                },
              })}
        />
      </Suspense>
    );
  }

  const save = (overwrite = false): void => {
    documents.save(path, { overwrite }).then(
      () => {
        toast.show({ title: t('code.editor.saved', { path }), tone: 'success' });
      },
      (error: unknown) => {
        toast.show({
          title: t('code.editor.saveFailed', { path }),
          description: t(`errors.code.${toApiErrorBody(error).code}`),
          tone: 'danger',
        });
      },
    );
  };
  const lsp = backend.language;

  return (
    <div className={styles['editor']}>
      {document.conflict ? (
        <Callout tone="warning" icon="warning" title={t('code.editor.conflict.title')}>
          <Stack gap="2">
            <Text>{t('code.editor.conflict.description')}</Text>
            <Inline gap="2" wrap>
              <Button
                variant="secondary"
                onClick={() => {
                  void documents.reload(path);
                }}
              >
                {t('code.editor.conflict.reload')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  save(true);
                }}
              >
                {t('code.editor.conflict.overwrite')}
              </Button>
            </Inline>
          </Stack>
        </Callout>
      ) : null}
      {readOnly && !viewable ? null : (
        <div className={styles['editor-actions']}>
          {viewable ? (
            <IconButton
              icon="image"
              label={t('code.editor.showPreview')}
              variant="ghost"
              onClick={() => {
                setSourceOf(null);
              }}
            />
          ) : null}
          {readOnly ? null : (
            <IconButton
              icon="check"
              label={t('code.editor.save')}
              disabled={!isDirty(document) || document.saving}
              aria-keyshortcuts="Control+S Meta+S"
              onClick={() => {
                save();
              }}
            />
          )}
        </div>
      )}
      <div className={styles['editor-body']}>
        <CodeEditor
          ref={handle}
          label={t('code.editor.label', { path })}
          documentKey={path}
          value={document.value}
          language={language}
          readOnly={readOnly}
          diagnostics={diagnostics}
          onChange={(value) => {
            documents.edit(path, value);
          }}
          onSave={() => {
            if (isDirty(document)) save();
          }}
          onCursorChange={(cursor) => {
            onCursor?.(cursor, language);
          }}
          {...(lsp === null
            ? {}
            : {
                onHover: async (position, signal) => {
                  const result = await lsp.request('hover', path, position, signal);
                  return result?.kind === 'hover' ? result.contents : null;
                },
                onComplete: async (request, signal) => {
                  const result = await lsp.request('completion', path, request.position, signal);
                  return result?.kind === 'completion' ? result.items : [];
                },
                onDefinition: (position) => {
                  void lsp.request('definition', path, position).then((result) => {
                    const target = result?.kind === 'definition' ? result.locations[0] : undefined;
                    if (target) {
                      openFile(target.path, {
                        line: target.range.start.line + 1,
                        column: target.range.start.character + 1,
                      });
                    }
                  });
                },
              })}
        />
      </div>
    </div>
  );
}

/** An agent edit in a DiffView, decided hunk by hunk. */
function EditReview({ path, partId }: { readonly path: string; readonly partId: string }) {
  const t = useCopy();
  const { agent, backend, keys } = useWorkspace();
  const messages = useAgentSelector(agent, selectMessages);
  const busyIds = useAgentSelector(agent, selectBusyIds);
  const part = useMemo(
    () =>
      messages
        .flatMap(agentParts)
        .find((candidate): candidate is FileEditPart => candidate.type === 'file_edit' && candidate.id === partId),
    [messages, partId],
  );
  const file = useQuery({
    queryKey: [...keys.root, 'review', path, part?.status ?? 'gone'],
    queryFn: ({ signal }) => backend.readFile(path, signal),
    enabled: part !== undefined,
  });
  if (part === undefined) {
    return (
      <div className={styles['center']}>
        <EmptyState icon="diff" title={t('code.editor.reviewGone')} />
      </div>
    );
  }
  if (file.status === 'pending') return <Skeleton lines={8} />;
  // A new file has nothing to read yet: its review is the hunks against an empty file.
  const current = file.status === 'success' ? file.data.content : '';
  const versions = editVersions(part, current);
  return (
    <DiffView
      label={t('code.changes.review', { path })}
      original={versions.original}
      modified={versions.modified}
      language={languageForPath(path)}
      hunks={part.hunks}
      {...(part.status === 'pending' && !busyIds.has(part.id)
        ? {
            onHunkDecision: (index: number, decision: 'accepted' | 'rejected') => {
              void agent.act({ kind: 'edit', editId: part.id, hunks: [{ index, decision }] });
            },
          }
        : {})}
    />
  );
}

/** A working-tree change: the file now against the index, read-only. */
function ChangeReview({ path }: { readonly path: string }) {
  const t = useCopy();
  const { backend, keys } = useWorkspace();
  const diff = useQuery({
    queryKey: keys.diff(path),
    queryFn: ({ signal }) => backend.gitDiff({ path }, signal),
  });
  const file = useQuery({
    queryKey: [...keys.root, 'change', path],
    queryFn: ({ signal }) => backend.readFile(path, signal).catch(() => null),
  });
  if (diff.status === 'pending' || file.status === 'pending') return <Skeleton lines={8} />;
  if (diff.status === 'error') {
    return <ErrorState compact error={toApiErrorBody(diff.error)} onRetry={() => void diff.refetch()} />;
  }
  const hunks = diff.data.files.find((entry) => entry.path === path)?.hunks ?? [];
  // A deleted file: everything was removed, so the original is the hunks' old side.
  const current = file.data?.content ?? '';
  const versions = changeVersions(hunks, current);
  return (
    <DiffView
      label={t('code.changes.review', { path })}
      original={versions.original}
      modified={versions.modified}
      language={languageForPath(path)}
    />
  );
}
