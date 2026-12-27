/**
 * The export entry points (capability `export`): one hook per kind gives the "Export…" menu item (or a function to
 * open the dialog) and the dialog to render. The dialogs are a lazy chunk (./ExportDialogSlot.tsx), loaded when
 * one opens. A hook returns null while its switch is off: no item, no dialog, no request.
 */
import { useCallback, useState, type ReactNode } from 'react';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { t } from '../../copy/index.ts';
import type { MenuItemSpec } from '@cuckcode/ui';
import { ExportDialogSlot } from './ExportDialogSlot.tsx';

export interface ConversationExportEntry {
  /** The "Export…" menu item for a conversation (the conversation header's More menu). */
  readonly itemFor: (conversationId: string) => MenuItemSpec;
  /** The dialog (render it once, anywhere). */
  readonly dialog: ReactNode;
}

/** The conversation export (capability `export.conversations`; `enabled` is the seam for tests). */
export function useConversationExport(
  enabled: boolean = CAPABILITIES.export.conversations,
): ConversationExportEntry | null {
  const [target, setTarget] = useState<string | null>(null);
  const itemFor = useCallback(
    (conversationId: string): MenuItemSpec => ({
      id: 'export',
      label: t('exporting.action'),
      icon: 'export',
      onSelect: () => {
        setTarget(conversationId);
      },
    }),
    [],
  );
  if (!enabled) return null;
  const dialog =
    target === null ? null : (
      <ExportDialogSlot
        key={target}
        kind="conversation"
        id={target}
        onClose={() => {
          setTarget(null);
        }}
      />
    );
  return { itemFor, dialog };
}

export interface DocumentExportEntry {
  readonly open: (documentId: string) => void;
  /** The dialog (render it once, anywhere). */
  readonly dialog: ReactNode;
}

/** The document export (capability `export.documents`; `enabled` is the seam for tests). */
export function useDocumentExport(enabled: boolean = CAPABILITIES.export.documents): DocumentExportEntry | null {
  const [target, setTarget] = useState<string | null>(null);
  const open = useCallback((documentId: string) => {
    setTarget(documentId);
  }, []);
  if (!enabled) return null;
  const dialog =
    target === null ? null : (
      <ExportDialogSlot
        key={target}
        kind="document"
        id={target}
        onClose={() => {
          setTarget(null);
        }}
      />
    );
  return { open, dialog };
}
