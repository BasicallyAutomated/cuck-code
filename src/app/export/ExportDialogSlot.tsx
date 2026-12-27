/**
 * Where an export dialog mounts: the lazy chunk of ./ExportDialogs.tsx, loaded the first time a dialog opens (a
 * switched-off kind never renders a slot, so its chunk is never requested).
 */
import { lazy, Suspense } from 'react';
import type { ExportDialogHostProps } from './ExportDialogs.tsx';

const ConversationExportDialog = lazy(() =>
  import('./ExportDialogs.tsx').then((module) => ({ default: module.ConversationExportDialog })),
);
const DocumentExportDialog = lazy(() =>
  import('./ExportDialogs.tsx').then((module) => ({ default: module.DocumentExportDialog })),
);

export function ExportDialogSlot({
  kind,
  ...props
}: ExportDialogHostProps & { readonly kind: 'conversation' | 'document' }) {
  return (
    <Suspense fallback={null}>
      {kind === 'conversation' ? <ConversationExportDialog {...props} /> : <DocumentExportDialog {...props} />}
    </Suspense>
  );
}
