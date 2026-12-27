/**
 * The documents a reply wrote or edited (`document` parts), one DocumentCard each, under its text: Open shows the
 * document in the canvas, and "Open in Documents" links to the tab when it ships. A child of the memoized
 * MessageRow: it reads the canvas through a stable context, so opening or closing the canvas re-renders no row.
 */
import { use, useRef } from 'react';
import { useCopy } from '../../../copy/index.ts';
import { Stack } from '@cuckcode/ui';
import { DocumentCard } from '@cuckcode/chat-ui';
import type { DocumentPart } from './canvas-state.ts';
import { CanvasCardsContext } from './context.ts';

export function ReplyDocuments({ documents }: { readonly documents: readonly DocumentPart[] }) {
  return (
    <Stack gap="2">
      {documents.map((part) => (
        <ReplyDocument key={`${part.documentId}:${String(part.version)}`} part={part} />
      ))}
    </Stack>
  );
}

function ReplyDocument({ part }: { readonly part: DocumentPart }) {
  const t = useCopy();
  const canvas = use(CanvasCardsContext);
  const openRef = useRef<HTMLButtonElement>(null);
  const documentsPath = canvas?.documentsPath(part.documentId) ?? null;
  return (
    <DocumentCard
      title={part.title}
      action={part.action}
      summary={part.summary}
      openRef={openRef}
      onOpen={() => {
        canvas?.open(part.documentId, openRef.current);
      }}
      {...(documentsPath === null ? {} : { link: { to: documentsPath, label: t('chat.canvas.openInDocuments') } })}
    />
  );
}
