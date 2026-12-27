/**
 * The canvas's content (its own lazy chunk; ./ChatCanvas.tsx mounts it beside the conversation or in a Sheet): the
 * open document through StateView (loading, error with Retry, the document), then:
 *
 *  - the title field over the editor — the rich-text editor (RichTextEditor, with a "Markdown" source view) with
 *    CAPABILITIES.chat.richCanvas, else the library's DocumentEditor with the preview drawn by the app's markdown
 *    pipeline (MarkdownPreview, keyed `canvas:<id>`) — autosaved through the documents API
 *    (./use-canvas-autosave.ts) with a version conflict shown as a Banner (Reload / Overwrite), like the Documents
 *    tab; the document stays markdown either way;
 *  - the assistant's versions (the server's version list, with the `document` parts of the loaded replies; oldest
 *    first) as a BranchNavigator: the
 *    newest is the working copy; an earlier one shows read-only (`getDocumentVersion`) with Restore and "Back to the
 *    latest". When a reply edits the document, the canvas takes the new version (unless unsaved edits are on screen:
 *    their save meets the conflict) and says so;
 *  - Copy (markdown), Download as .md, Open in Documents (only when that tab ships), and Close (the side pane; the
 *    Sheet brings its own).
 *
 * Typing re-renders this panel only: the conversation beside it is another subtree, and nothing here writes to the
 * chat stores. Focus: the title field takes focus once the document loads when the open asked for it.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import type { Id, MarkdownDocument } from '../../../api/contract/index.ts';
import { CAPABILITIES } from '../../../../config/capabilities.ts';
import { MarkdownPreview } from '../../../app/markdown/index.ts';
import {
  markdownSourceEditor,
  openRichTextLink,
  useMarkdownFormat,
  useRichTextImages,
  useRichTextShortcutsHelp,
} from '../../../app/rich-text/index.ts';
import { toApiErrorBody, toAsyncState } from '../../../app/shell/index.ts';
import { useCopy } from '../../../copy/index.ts';
import {
  Banner,
  DocumentEditor,
  IconButton,
  RichTextEditor,
  Spinner,
  StateView,
  Text,
  TextField,
  Toolbar,
  useAnnounce,
  type ToolbarItemSpec,
} from '@cuckcode/ui';
import { BranchNavigator } from '@cuckcode/chat-ui';
import { useChatRuntime } from '../state/hooks.ts';
import type { ChatRuntime } from '../state/runtime.ts';
import { canvasKeys, collectSteps, markdownFileName, mergeSteps, type CanvasStep } from './canvas-state.ts';
import { documentsPathOf } from './context.ts';
import { useCanvasAutosave } from './use-canvas-autosave.ts';
import type { CanvasSource } from '../../../app/session-chat/types.ts';
import styles from './canvas.module.css';

/** What "Download as .md" saves. */
const MARKDOWN_TYPE = 'text/markdown;charset=utf-8';

/** The open document's preview in the markdown render cache (its key and eviction scope). */
const previewKeyOf = (documentId: Id): string => `canvas:${documentId}`;

const never = (): boolean => false;

export interface CanvasPanelProps {
  /** The conversation beside it, as the canvas reads it. */
  readonly source: CanvasSource;
  readonly documentId: Id;
  /** `pane`: beside the conversation (it draws its own Close); `sheet`: inside the Sheet (which has one). */
  readonly presentation: 'pane' | 'sheet';
  /** Move focus to the title field once the document is on screen (an open the user asked for). */
  readonly focusTitle: boolean;
  readonly onClose: () => void;
}

export function CanvasPanel({ source, documentId, presentation, focusTitle, onClose }: CanvasPanelProps) {
  const t = useCopy();
  const runtime = useChatRuntime();
  const { api } = runtime.services;
  const query = useQuery({
    queryKey: canvasKeys.document(documentId),
    queryFn: ({ signal }) => api.getDocument(documentId, { signal }),
    staleTime: 0,
    retry: false,
  });
  const { refetch } = query;
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
    void refetch();
  });
  const [heading, setHeading] = useState<string | null>(null);
  const name =
    heading === null
      ? t('chat.canvas.label')
      : t('chat.canvas.region', { title: heading.trim() === '' ? t('chat.canvas.untitled') : heading });

  const body = (
    <StateView
      state={state}
      label={t('chat.canvas.documentRegion')}
      isEmpty={never}
      errorTitle={t('chat.canvas.errorTitle')}
    >
      {(document) => (
        <CanvasWorkspace
          key={document.id}
          initial={document}
          latest={document}
          runtime={runtime}
          source={source}
          focusTitle={focusTitle}
          onHeading={setHeading}
        />
      )}
    </StateView>
  );

  if (presentation === 'sheet') return <div className={styles['sheet-body']}>{body}</div>;
  return (
    <section className={styles['pane']} aria-label={name}>
      <div className={styles['pane-bar']}>
        <Text size="sm" weight="semibold" tone="muted">
          {t('chat.canvas.label')}
        </Text>
        <IconButton icon="close" variant="ghost" size="sm" label={t('chat.canvas.close')} onClick={onClose} />
      </div>
      <div className={styles['pane-body']}>{body}</div>
    </section>
  );
}

interface WorkspaceProps {
  /** The server's copy when it first loaded (later answers never replace the draft). */
  readonly initial: MarkdownDocument;
  /** The server's copy as last fetched: a newer version is taken when nothing unsaved is in the way. */
  readonly latest: MarkdownDocument;
  readonly runtime: ChatRuntime;
  readonly source: CanvasSource;
  readonly focusTitle: boolean;
  readonly onHeading: (title: string | null) => void;
}

/** The assistant's versions of the document in the loaded conversation, kept up to date as replies settle. */
function useReplySteps(source: CanvasSource, documentId: Id): readonly CanvasStep[] {
  const read = (): CanvasStep[] => collectSteps(source.messages(), documentId);
  const [steps, setSteps] = useState<readonly CanvasStep[]>(read);
  const readRef = useRef(read);
  useEffect(() => {
    readRef.current = read;
  });
  useEffect(() => {
    const update = (): void => {
      const next = readRef.current();
      setSteps((current) =>
        current.length === next.length && current.every((step, at) => step.version === next[at]?.version)
          ? current
          : next,
      );
    };
    update();
    const offIndex = source.subscribe(update);
    const offSettled = source.onReplySettled(update);
    return () => {
      offIndex();
      offSettled();
    };
  }, [source]);
  return steps;
}

/**
 * The assistant's versions of the document: the server's list (every one, however far back in the conversation
 * the reply that wrote it is) merged with the loaded replies' (`mergeSteps`). A reply that writes a version the
 * list does not have yet fetches the list again. A failed list leaves the replies' steps: stepping back is a
 * convenience, the working copy never depends on it.
 */
function useSteps(runtime: ChatRuntime, source: CanvasSource, documentId: Id): readonly CanvasStep[] {
  const { api } = runtime.services;
  const fromReplies = useReplySteps(source, documentId);
  const listed = useQuery({
    queryKey: canvasKeys.versions(documentId),
    queryFn: ({ signal }) => api.listDocumentVersions(documentId, { signal }),
    retry: false,
  });
  const { refetch } = listed;
  const newestReply = fromReplies.at(-1)?.version ?? 0;
  const listedVersions = listed.data?.items;
  const unlisted = listedVersions !== undefined && !listedVersions.some((entry) => entry.version === newestReply);
  useEffect(() => {
    if (newestReply > 0 && unlisted) void refetch();
  }, [newestReply, unlisted, refetch]);
  return useMemo(() => mergeSteps(listedVersions, fromReplies), [listedVersions, fromReplies]);
}

function CanvasWorkspace({ initial, latest, runtime, source, focusTitle, onHeading }: WorkspaceProps) {
  const t = useCopy();
  const announce = useAnnounce();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { api, markdown, platform } = runtime.services;
  const markdownFormat = useMarkdownFormat();
  const images = useRichTextImages();
  useRichTextShortcutsHelp(CAPABILITIES.chat.richCanvas);
  const documentId = initial.id;
  const [initialDocument] = useState(initial);
  const autosave = useCanvasAutosave({
    initial: initialDocument,
    save: (draft, version) =>
      api.updateDocument(documentId, { ...draft, version }).then((saved) => {
        client.setQueryData(canvasKeys.document(documentId), saved);
        return saved;
      }),
  });
  const { draft, adopt } = autosave;
  const titleRef = useRef<HTMLInputElement>(null);
  const draftTitle = useRef(draft.title);
  useEffect(() => {
    draftTitle.current = draft.title;
  });
  const steps = useSteps(runtime, source, documentId);
  /** The step on screen; null = the newest (the working copy). */
  const [selected, setSelected] = useState<number | null>(null);
  const newest = steps.length - 1;
  const viewing = selected !== null && selected < newest ? (steps[selected] ?? null) : null;

  useEffect(() => {
    onHeading(draft.title);
  }, [draft.title, onHeading]);
  useEffect(
    () => () => {
      onHeading(null);
    },
    [onHeading],
  );

  useLayoutEffect(() => {
    if (focusTitle) titleRef.current?.focus();
  }, [focusTitle]);

  // A newer server copy (a refetch: the canvas reopened, or a reply edited it) replaces a clean draft.
  useEffect(() => {
    adopt(latest);
  }, [adopt, latest]);

  // A reply wrote a newer version while the canvas is open: fetch it, show the newest step and say so.
  const newestVersion = steps.at(-1)?.version ?? 0;
  const seenVersion = useRef(newestVersion);
  useEffect(() => {
    if (newestVersion <= seenVersion.current) return;
    seenVersion.current = newestVersion;
    setSelected(null);
    void client.invalidateQueries({ queryKey: canvasKeys.document(documentId) });
    announce(
      t('chat.canvas.announce.newVersion', {
        title: draftTitle.current.trim() === '' ? t('chat.canvas.untitled') : draftTitle.current,
        index: String(steps.length),
        count: String(steps.length),
      }),
    );
  }, [newestVersion, steps.length, client, documentId, announce, t]);

  const resolveConflict = (keepMine: boolean): void => {
    api.getDocument(documentId).then(
      (latest) => {
        if (keepMine) autosave.overwrite(latest);
        else autosave.reload(latest);
      },
      (error: unknown) => {
        announce(
          t('chat.canvas.conflict.failed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) }),
          'assertive',
        );
      },
    );
  };

  const previewKey = previewKeyOf(documentId);
  const renderPreview = (source: string) => (
    <MarkdownPreview client={markdown} renderKey={previewKey} scope={previewKey} markdown={source} images={api} />
  );

  const documentsPath = documentsPathOf(documentId);
  const shareItems: ToolbarItemSpec[] = [
    {
      id: 'copy',
      label: t('chat.canvas.copy'),
      icon: 'copy',
      onClick: () => {
        void platform.copyText(draft.body).then((copied) => {
          announce(copied ? t('chat.canvas.announce.copied') : t('chat.canvas.announce.copyFailed'));
        });
      },
    },
    // Only where the platform can save files (the browser's downloads; not the desktop app, which offers Copy).
    ...(platform.saveFile === undefined
      ? []
      : [
          {
            id: 'download',
            label: t('chat.canvas.download'),
            icon: 'download' as const,
            onClick: () => {
              const save = platform.saveFile;
              if (save === undefined) return;
              void save({ name: markdownFileName(draft.title), type: MARKDOWN_TYPE, data: draft.body }).then(
                (saved) => {
                  announce(saved ? t('chat.canvas.announce.downloaded') : t('chat.canvas.announce.downloadFailed'));
                },
              );
            },
          },
        ]),
    ...(documentsPath === null
      ? []
      : [
          {
            id: 'documents',
            label: t('chat.canvas.openInDocuments'),
            icon: 'externalLink' as const,
            onClick: () => {
              void navigate(documentsPath);
            },
          },
        ]),
  ];

  const position = viewing === null ? newest : (selected ?? newest);

  return (
    <div className={styles['workspace']}>
      <TextField
        ref={titleRef}
        label={t('chat.canvas.titleLabel')}
        hideLabel
        placeholder={t('chat.canvas.titlePlaceholder')}
        value={draft.title}
        onChange={autosave.setTitle}
        disabled={viewing !== null}
      />
      <div className={styles['controls']}>
        {steps.length > 1 ? (
          <BranchNavigator
            versions={{ ids: steps.map((step) => String(step.version)), index: Math.max(0, position) }}
            onChange={(index) => {
              setSelected(index >= newest ? null : index);
            }}
          />
        ) : (
          <span />
        )}
        <Toolbar
          label={t('chat.canvas.actions')}
          groups={[{ id: 'share', label: t('chat.canvas.actionsGroup'), items: shareItems }]}
        />
      </div>
      {autosave.conflict ? (
        <Banner
          tone="warning"
          title={t('chat.canvas.conflict.title')}
          description={t('chat.canvas.conflict.description')}
          action={{
            label: t('chat.canvas.conflict.reload'),
            onClick: () => {
              resolveConflict(false);
            },
          }}
          secondaryAction={{
            label: t('chat.canvas.conflict.overwrite'),
            onClick: () => {
              resolveConflict(true);
            },
          }}
          announce
        />
      ) : null}
      {viewing === null ? (
        <div className={styles['editor']}>
          {CAPABILITIES.chat.richCanvas ? (
            <RichTextEditor
              label={t('chat.canvas.bodyLabel')}
              placeholder={t('chat.canvas.bodyPlaceholder')}
              value={draft.body}
              onChange={autosave.setBody}
              format={markdownFormat}
              sourceEditor={markdownSourceEditor}
              images={images}
              onOpenLink={(href) => {
                openRichTextLink(platform, href);
              }}
              saveState={autosave.saveState}
              // A conflict is resolved in the banner: retrying the same save would only meet it again.
              {...(autosave.conflict ? {} : { onRetrySave: autosave.saveNow })}
            />
          ) : (
            <DocumentEditor
              label={t('chat.canvas.bodyLabel')}
              placeholder={t('chat.canvas.bodyPlaceholder')}
              value={draft.body}
              onChange={autosave.setBody}
              renderPreview={renderPreview}
              saveState={autosave.saveState}
              // A conflict is resolved in the banner: retrying the same save would only meet it again.
              {...(autosave.conflict ? {} : { onRetrySave: autosave.saveNow })}
            />
          )}
        </div>
      ) : (
        <EarlierVersion
          documentId={documentId}
          step={viewing}
          index={position + 1}
          count={steps.length}
          runtime={runtime}
          renderPreview={renderPreview}
          onRestore={(document) => {
            autosave.setBody(document.body);
            setSelected(null);
            announce(t('chat.canvas.announce.restored', { index: String(position + 1) }));
          }}
          onLatest={() => {
            setSelected(null);
          }}
        />
      )}
    </div>
  );
}

interface EarlierVersionProps {
  readonly documentId: Id;
  readonly step: CanvasStep;
  /** 1-based position among the steps, and their count. */
  readonly index: number;
  readonly count: number;
  readonly runtime: ChatRuntime;
  readonly renderPreview: (source: string) => ReactNode;
  readonly onRestore: (document: MarkdownDocument) => void;
  readonly onLatest: () => void;
}

/** An earlier version, as the assistant left it: read-only, with Restore and "Back to the latest". */
function EarlierVersion({
  documentId,
  step,
  index,
  count,
  runtime,
  renderPreview,
  onRestore,
  onLatest,
}: EarlierVersionProps) {
  const t = useCopy();
  const { api } = runtime.services;
  const query = useQuery({
    queryKey: canvasKeys.version(documentId, step.version),
    queryFn: ({ signal }) => api.getDocumentVersion(documentId, step.version, { signal }),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const { refetch } = query;
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
    void refetch();
  });
  const title = t('chat.canvas.version.title', { index: String(index), count: String(count) });
  const restorable = query.data;
  return (
    <>
      <Banner
        tone="neutral"
        icon="clock"
        title={title}
        description={t('chat.canvas.version.description')}
        {...(restorable === undefined
          ? {}
          : {
              action: {
                label: t('chat.canvas.version.restore'),
                onClick: () => {
                  onRestore(restorable);
                },
              },
            })}
        secondaryAction={{ label: t('chat.canvas.version.latest'), onClick: onLatest }}
      />
      <div className={styles['editor']}>
        <StateView
          state={state}
          label={title}
          isEmpty={never}
          errorTitle={t('chat.canvas.version.failed')}
          loading={<Spinner label={t('chat.canvas.loading')} />}
        >
          {(document) => (
            <DocumentEditor
              key={document.version}
              label={t('chat.canvas.bodyLabel')}
              value={document.body}
              onChange={() => undefined}
              readOnly
              defaultMode="preview"
              renderPreview={renderPreview}
            />
          )}
        </StateView>
      </div>
    </>
  );
}
