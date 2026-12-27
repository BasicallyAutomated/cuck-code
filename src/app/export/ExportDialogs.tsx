/**
 * The export dialogs (capability `export`; loaded lazily by ./use-export.tsx when one opens): the library's
 * ExportDialog over the content (src/app/export/load.ts), the file writers and the hand-off.
 *
 *  - The content loads when the dialog opens, so the action runs inside the user's gesture: Download needs no
 *    await before `Platform.saveFile`, Copy none before `copyText`.
 *  - Download where the platform saves files, else Copy (the desktop app, see src/platform/tauri/adapter.ts).
 *  - PDF opens the print view (`paths.print`), where Save as PDF opens the system print dialog. Offered only with
 *    `export.pdf` and a platform that prints.
 *  - A document's HTML is rendered by markdown.worker (`MarkdownClient.renderHtml`) as soon as HTML is chosen.
 */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import type { MarkdownDocument } from '../../api/contract/index.ts';
import { DIRECTION, LOCALE, t, type CopyText } from '../../copy/index.ts';
import { ExportDialog, useAnnounce, type ExportOptionItem, type ExportFormatSpec } from '@cuckcode/ui';
import { paths } from '../route-paths.ts';
import { useServices } from '../services.ts';
import { toApiErrorBody } from '../shell/async-state.ts';
import { conversationJson, conversationMarkdown } from './conversation.ts';
import {
  availableOptions,
  conversationFormats,
  defaultOptions,
  documentFormats,
  fileNameOf,
  FORMAT_FILES,
  type AnyExportFormat,
  type ConversationFormat,
  type ConversationOption,
  type ConversationOptions,
  type DocumentFormat,
  type ExportFileFormat,
} from './formats.ts';
import { conversationExportQuery, documentExportQuery } from './load.ts';
import { exportStylesheet, liveTokenReader } from './stylesheet.ts';

/** What a dialog needs from its host. */
export interface ExportDialogHostProps {
  readonly id: string;
  readonly onClose: () => void;
}

function formatSpecs<F extends AnyExportFormat>(formats: readonly F[]): ExportFormatSpec<F>[] {
  return formats.map((id) => {
    const format: AnyExportFormat = id;
    return {
      id,
      label: t(`exporting.formats.${format}.label`),
      description: t(`exporting.formats.${format}.description`),
    };
  });
}

/** What the dialog's action says for a format on this platform. */
function actionLabel(format: AnyExportFormat, canSave: boolean): CopyText {
  if (format === 'pdf') return t('exporting.actions.print');
  return canSave ? t('exporting.actions.download') : t('exporting.actions.copy');
}

/** Hands a finished file on: the platform's downloads, else the clipboard. Announces the outcome. */
function useDeliver(): (file: { name: string; type: string; data: string }) => void {
  const { platform } = useServices();
  const announce = useAnnounce();
  return useCallback(
    (file) => {
      const save = platform.saveFile;
      if (save !== undefined) {
        void save(file).then((saved) => {
          announce(
            saved
              ? t('exporting.announce.downloaded')
              : t('exporting.announce.failed', { reason: t('errors.code.unknown') }),
            saved ? 'polite' : 'assertive',
          );
        });
        return;
      }
      void platform.copyText(file.data).then((copied) => {
        announce(
          copied
            ? t('exporting.announce.copied')
            : t('exporting.announce.failed', { reason: t('errors.code.unknown') }),
          copied ? 'polite' : 'assertive',
        );
      });
    },
    [platform, announce],
  );
}

const errorText = (error: unknown): CopyText =>
  t('exporting.announce.loadFailed', { reason: t(`errors.code.${toApiErrorBody(error).code}`) });

// ── conversations ───────────────────────────────────────────────────────────────────────────────

export function ConversationExportDialog({ id: conversationId, onClose }: ExportDialogHostProps) {
  const { api, platform } = useServices();
  const navigate = useNavigate();
  const deliver = useDeliver();
  const formats = conversationFormats(CAPABILITIES.export.pdf && platform.print !== undefined);
  const [format, setFormat] = useState<ConversationFormat>('markdown');
  const [options, setOptions] = useState<ConversationOptions>(defaultOptions);
  const query = useQuery(conversationExportQuery(api, conversationId));

  const optionItems: ExportOptionItem<ConversationOption>[] =
    format === 'json'
      ? []
      : availableOptions().map((id) => ({
          id,
          label: t(`exporting.options.${id}.label`),
          description: t(`exporting.options.${id}.description`),
          checked: options[id],
        }));

  const submit = (): void => {
    if (format === 'pdf') {
      const include = availableOptions().filter((id) => options[id]);
      onClose();
      void navigate(paths.print('conversation', conversationId, include));
      return;
    }
    const data = query.data;
    if (data === undefined) return;
    const file = FORMAT_FILES[format];
    deliver({
      name: fileNameOf(data.conversation.title, t('exporting.file.untitled'), file.extension),
      type: file.type,
      data: format === 'json' ? conversationJson(data) : conversationMarkdown(data, options),
    });
    onClose();
  };

  return (
    <ExportDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('exporting.dialog.conversationTitle')}
      description={t('exporting.dialog.description')}
      formatLabel={t('exporting.dialog.format')}
      formats={formatSpecs(formats)}
      format={format}
      onFormatChange={setFormat}
      options={optionItems}
      optionsLabel={t('exporting.dialog.include')}
      onOptionChange={(id, checked) => {
        setOptions((current) => ({ ...current, [id]: checked }));
      }}
      action={{ label: actionLabel(format, platform.saveFile !== undefined) }}
      onSubmit={submit}
      status={format === 'pdf' ? 'ready' : query.isError ? 'error' : query.data === undefined ? 'loading' : 'ready'}
      loadingLabel={t('exporting.dialog.loading')}
      {...(query.isError ? { error: errorText(query.error) } : {})}
      onRetry={() => {
        void query.refetch();
      }}
    />
  );
}

// ── documents ───────────────────────────────────────────────────────────────────────────────────

function documentFile(document: MarkdownDocument, format: ExportFileFormat, html: string | undefined) {
  const file = FORMAT_FILES[format];
  return {
    name: fileNameOf(document.title, t('exporting.file.untitled'), file.extension),
    type: file.type,
    data: format === 'html' ? (html ?? '') : document.body,
  };
}

export function DocumentExportDialog({ id: documentId, onClose }: ExportDialogHostProps) {
  const { api, platform, markdown } = useServices();
  const navigate = useNavigate();
  const deliver = useDeliver();
  const formats = documentFormats(CAPABILITIES.export.pdf && platform.print !== undefined);
  const [format, setFormat] = useState<DocumentFormat>('markdown');
  const query = useQuery(documentExportQuery(api, documentId));
  const document = query.data;
  const html = useQuery({
    queryKey: ['export', 'html', documentId, document?.version ?? -1],
    enabled: format === 'html' && document !== undefined,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async (): Promise<string> => {
      if (document === undefined || markdown.renderHtml === undefined) throw new Error('export: nothing to render');
      return markdown.renderHtml(document.body, {
        title: document.title.trim() === '' ? t('exporting.file.untitled') : document.title,
        lang: LOCALE,
        dir: DIRECTION,
        stylesheet: exportStylesheet(liveTokenReader()),
      });
    },
  });

  const failure = query.isError ? query.error : format === 'html' && html.isError ? html.error : undefined;
  const loading = document === undefined || (format === 'html' && html.data === undefined);

  const submit = (): void => {
    if (format === 'pdf') {
      onClose();
      void navigate(paths.print('document', documentId));
      return;
    }
    if (document === undefined) return;
    deliver(documentFile(document, format, html.data));
    onClose();
  };

  return (
    <ExportDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('exporting.dialog.documentTitle')}
      description={t('exporting.dialog.description')}
      formatLabel={t('exporting.dialog.format')}
      formats={formatSpecs(formats)}
      format={format}
      onFormatChange={setFormat}
      action={{ label: actionLabel(format, platform.saveFile !== undefined) }}
      onSubmit={submit}
      status={format === 'pdf' ? 'ready' : failure !== undefined ? 'error' : loading ? 'loading' : 'ready'}
      loadingLabel={t('exporting.dialog.loading')}
      {...(failure === undefined ? {} : { error: errorText(failure) })}
      onRetry={() => {
        void (query.isError ? query.refetch() : html.refetch());
      }}
    />
  );
}
