/**
 * The print view (capability `export.pdf`): `/print/conversation/<id>?include=…` and `/print/document/<id>`, routed
 * outside the shell (src/app/router.tsx), so the page alone prints. The library's PrintLayout draws it: a
 * screen-only toolbar (Back, Save as PDF) over the PrintPage, whose print stylesheet makes the paper version.
 *
 *  - Content: the same queries as the ExportDialog (./load.ts; the dialog's load is reused), text rendered by the
 *    app's markdown pipeline (MarkdownPreview), parts as PrintBlocks per the `include` options (only those the
 *    chat shows at all: ./formats.ts).
 *  - The document title becomes the export's title, which the print dialog offers as the PDF's file name.
 *  - Save as PDF calls `Platform.print` (the system print dialog); a platform without it shows no action.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import type { Conversation, Message, MessagePart } from '../../api/contract/index.ts';
import { t, type CopyText } from '../../copy/index.ts';
import {
  Link,
  PrintBlock,
  PrintHeader,
  PrintLayout,
  PrintMessage,
  Spinner,
  StateView,
  type PrintToolbarProps,
} from '@cuckcode/ui';
import { MarkdownPreview } from '../markdown/index.ts';
import { paths, PRINT_INCLUDE_PARAM } from '../route-paths.ts';
import { useServices } from '../services.ts';
import { toAsyncState } from '../shell/async-state.ts';
import { formatCount, pluralForm } from '../shell/format.ts';
import { authorName, formatDateTime, partsOf, referenceLine, type ConversationExport } from './conversation.ts';
import type { ConversationOptions } from './formats.ts';
import { conversationExportQuery, documentExportQuery } from './load.ts';
import { includeOptions, isPrintKind, PRINT_ID_PARAM, PRINT_KIND_PARAM, printRenderKeys } from './print-params.ts';

/** The document title while the view shows: the print dialog offers it as the PDF's name. */
function usePrintTitle(title: string | undefined): void {
  useEffect(() => {
    if (title === undefined) return undefined;
    const previous = document.title;
    document.title = t('exporting.print.pageTitle', { title });
    return () => {
      document.title = previous;
    };
  }, [title]);
}

function useToolbar(): PrintToolbarProps {
  const { platform } = useServices();
  const navigate = useNavigate();
  const location = useLocation();
  const print = platform.print;
  return {
    back: {
      label: t('exporting.print.back'),
      onClick: () => {
        // Back where the user came from; a print view opened directly goes home instead.
        if (location.key === 'default') void navigate(paths.home());
        else void navigate(-1);
      },
    },
    hint: t('exporting.print.hint'),
    actions:
      print === undefined
        ? []
        : [{ id: 'print', label: t('exporting.print.save'), icon: 'print', primary: true, onClick: print }],
  };
}

function Loading() {
  return <Spinner label={t('exporting.print.loading')} />;
}

function MessageParts({ message, options }: { message: Message; options: ConversationOptions }) {
  const parts = partsOf(message);
  const results = new Map<string, Extract<MessagePart, { type: 'tool_result' }>>();
  for (const part of parts) if (part.type === 'tool_result') results.set(part.toolCallId, part);
  const blocks: ReactNode[] = [];
  parts.forEach((part, index) => {
    const key = `${part.type}-${String(index)}`;
    if (part.type === 'thinking' && options.thinking) {
      blocks.push(
        <PrintBlock key={key} label={t('exporting.file.thinking')}>
          {part.text}
        </PrintBlock>,
      );
    }
    if (part.type === 'tool_call' && options.toolCalls) {
      const result = results.get(part.id);
      blocks.push(
        <PrintBlock key={key} label={t('exporting.file.toolCall', { name: part.name })} variant="code">
          {part.input}
        </PrintBlock>,
      );
      if (result !== undefined) {
        blocks.push(
          <PrintBlock
            key={`${key}-result`}
            label={t('exporting.file.toolResult')}
            variant="code"
            {...(result.isError ? { tone: 'danger' as const, meta: t('exporting.file.toolFailed') } : {})}
          >
            {result.output}
          </PrintBlock>,
        );
      }
    }
  });
  const sources = parts.filter((part) => part.type === 'citation');
  if (options.citations && sources.length > 0) {
    blocks.push(
      <PrintBlock
        key="sources"
        label={t('exporting.file.sources')}
        ordered
        items={sources.map((source) => ({
          id: source.id,
          content: (
            <Link to={source.url} external>
              {source.title}
            </Link>
          ),
        }))}
      />,
    );
  }
  const files = parts.filter((part) => part.type === 'attachment');
  if (options.attachments && files.length > 0) {
    blocks.push(
      <PrintBlock
        key="attachments"
        label={t('exporting.file.attachments')}
        items={files.map(({ attachment }) => ({
          id: attachment.id,
          content:
            attachment.url === null ? (
              attachment.name
            ) : (
              <Link to={attachment.url} external>
                {attachment.name}
              </Link>
            ),
        }))}
      />,
    );
  }
  const references = parts.map(referenceLine).filter((line): line is CopyText => line !== undefined);
  if (references.length > 0) {
    blocks.push(
      <PrintBlock
        key="references"
        label={t('exporting.file.references')}
        items={references.map((line, index) => ({ id: String(index), content: line }))}
      />,
    );
  }
  return blocks.length === 0 ? null : <>{blocks}</>;
}

function ConversationPrint({ data, options }: { data: ConversationExport; options: ConversationOptions }) {
  const { markdown, api } = useServices();
  const { conversation, messages } = data;
  const title = conversationTitle(conversation);
  const count = { count: formatCount(messages.length) };
  return (
    <>
      <PrintHeader
        eyebrow={t('exporting.print.eyebrow.conversation')}
        title={title}
        meta={[
          t('exporting.file.exported', { date: formatDateTime(new Date().toISOString()) }),
          pluralForm(messages.length) === 'one'
            ? t('exporting.file.messages.one', count)
            : t('exporting.file.messages.other', count),
        ]}
      />
      {messages.map((message) => (
        <PrintMessage
          key={message.id}
          author={authorName(message, conversation)}
          authorKind={message.author?.kind ?? (message.role === 'assistant' ? 'assistant' : 'user')}
          {...(options.metadata ? { time: formatDateTime(message.createdAt) } : {})}
          {...(options.metadata && message.model !== undefined
            ? { meta: t('exporting.file.model', { model: message.model }) }
            : {})}
          parts={<MessageParts message={message} options={options} />}
        >
          {message.deletedAt !== undefined ? (
            t('exporting.file.deleted')
          ) : (
            <MarkdownPreview
              client={markdown}
              renderKey={printRenderKeys.message(message.id)}
              markdown={message.content}
              scope={printRenderKeys.scope('conversation', conversation.id)}
              images={api}
            />
          )}
        </PrintMessage>
      ))}
    </>
  );
}

const conversationTitle = (conversation: Conversation): string =>
  conversation.title.trim() === '' ? t('exporting.file.untitled') : conversation.title;

function ConversationView({ id }: { id: string }) {
  const { api } = useServices();
  const [search] = useSearchParams();
  const query = useQuery(conversationExportQuery(api, id));
  const options = includeOptions(search.get(PRINT_INCLUDE_PARAM));
  const title = query.data === undefined ? undefined : conversationTitle(query.data.conversation);
  usePrintTitle(title);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
    void query.refetch();
  });
  return (
    <PrintLayout
      toolbar={useToolbar()}
      label={t('exporting.print.region', { title: title ?? t('exporting.file.untitled') })}
    >
      <StateView
        state={state}
        label={t('exporting.print.eyebrow.conversation')}
        errorTitle={t('exporting.print.error')}
        loading={<Loading />}
      >
        {(data) => <ConversationPrint data={data} options={options} />}
      </StateView>
    </PrintLayout>
  );
}

function DocumentView({ id }: { id: string }) {
  const { api, markdown } = useServices();
  const query = useQuery(documentExportQuery(api, id));
  const title =
    query.data === undefined
      ? undefined
      : query.data.title.trim() === ''
        ? t('exporting.file.untitled')
        : query.data.title;
  usePrintTitle(title);
  const state = toAsyncState({ status: query.status, data: query.data, error: query.error }, () => {
    void query.refetch();
  });
  return (
    <PrintLayout
      toolbar={useToolbar()}
      label={t('exporting.print.region', { title: title ?? t('exporting.file.untitled') })}
    >
      <StateView
        state={state}
        label={t('exporting.print.eyebrow.document')}
        errorTitle={t('exporting.print.error')}
        loading={<Loading />}
      >
        {(document) => (
          <>
            <PrintHeader
              eyebrow={t('exporting.print.eyebrow.document')}
              title={title ?? t('exporting.file.untitled')}
              meta={[t('exporting.file.exported', { date: formatDateTime(new Date().toISOString()) })]}
            />
            <MarkdownPreview
              client={markdown}
              renderKey={printRenderKeys.document(document.id)}
              markdown={document.body}
              scope={printRenderKeys.scope('document', document.id)}
              images={api}
            />
          </>
        )}
      </StateView>
    </PrintLayout>
  );
}

export function PrintView() {
  const params = useParams();
  const kind = params[PRINT_KIND_PARAM];
  const id = params[PRINT_ID_PARAM];
  // An unknown kind is a broken link: go home rather than print nothing.
  if (!isPrintKind(kind) || id === undefined) return <Navigate to={paths.home()} replace />;
  // The view's landmark: the layout (toolbar and page) is all there is outside the shell.
  return (
    <main>{kind === 'conversation' ? <ConversationView key={id} id={id} /> : <DocumentView key={id} id={id} />}</main>
  );
}

/** The route module's component (object-form lazy route). */
export const Component = PrintView;
