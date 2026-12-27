/**
 * The desktop text menu's model (./NativeTextMenu.tsx): what a right-click landed on, and the Cut / Copy / Paste /
 * Select all items that fit it. The Linux desktop app shows this menu in place of WebKitGTK's own (which the native
 * context menu policy turns off everywhere, ./route-effects.ts), so a right-click on a text field, the code or rich
 * text editors (contenteditable) or selected text is never empty, and anywhere else shows nothing.
 *
 * Captured when the menu opens: the field and its selection, or the editor and its selected range, or the selected
 * text. The menu takes focus while it is open, so each action first puts focus and the selection back.
 */
import type { MenuItemSpec } from '@cuckcode/ui';
import type { CopyText } from '../../copy/index.ts';

/** Whether this window gets the text menu: the desktop app on Linux, outside `tauri dev` (where Inspect stays). */
export function wantsNativeTextMenu(kind: string, os: string): boolean {
  return kind === 'tauri' && os === 'linux' && !import.meta.env.DEV;
}

/** Input types that hold editable text (the others are buttons, boxes, pickers). */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number']);

const EDITOR_SELECTOR = '[contenteditable]:not([contenteditable="false"])';

export type TextMenuTarget =
  | {
      readonly kind: 'field';
      readonly element: HTMLInputElement | HTMLTextAreaElement;
      readonly start: number;
      readonly end: number;
      /** The selected text; '' for a password (never copied out). */
      readonly selected: string;
      readonly editable: boolean;
      readonly secret: boolean;
    }
  | { readonly kind: 'editor'; readonly element: HTMLElement; readonly range: Range | null; readonly selected: string }
  | { readonly kind: 'selection'; readonly selected: string };

function textField(element: Element | null): HTMLInputElement | HTMLTextAreaElement | null {
  if (element instanceof HTMLTextAreaElement) return element;
  if (element instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(element.type)) return element;
  return null;
}

/** What the right-click on `target` is about, or null where the menu has nothing to offer. */
export function textMenuTargetOf(target: EventTarget | null, doc: Document): TextMenuTarget | null {
  const element = target instanceof Element ? target : null;
  const field = textField(element?.closest('input, textarea') ?? null);
  if (field !== null) {
    const start = field.selectionStart ?? 0;
    const end = field.selectionEnd ?? start;
    const secret = field instanceof HTMLInputElement && field.type === 'password';
    return {
      kind: 'field',
      element: field,
      start,
      end,
      selected: secret ? '' : field.value.slice(start, end),
      editable: !field.readOnly && !field.disabled,
      secret,
    };
  }
  const selection = doc.getSelection();
  const editor = element?.closest<HTMLElement>(EDITOR_SELECTOR) ?? null;
  if (editor !== null) {
    const inside = selection !== null && selection.rangeCount > 0 && editor.contains(selection.anchorNode);
    const range = inside ? selection.getRangeAt(0).cloneRange() : null;
    return { kind: 'editor', element: editor, range, selected: range?.toString() ?? '' };
  }
  const selected = selection === null || selection.isCollapsed ? '' : selection.toString();
  return selected === '' ? null : { kind: 'selection', selected };
}

/** Puts focus and the selection captured at open back, so an edit lands where the person right-clicked. */
function restore(target: TextMenuTarget): void {
  if (target.kind === 'field') {
    target.element.focus();
    target.element.setSelectionRange(target.start, target.end);
  } else if (target.kind === 'editor') {
    target.element.focus();
    const selection = target.element.ownerDocument.getSelection();
    if (target.range !== null && selection !== null) {
      selection.removeAllRanges();
      selection.addRange(target.range);
    }
  }
}

/**
 * An edit through the document's editing commands: the field or editor sees a real input (React's onChange, the
 * editors' own input handling, the undo stack), which assigning `value` would bypass.
 */
function edit(doc: Document, command: 'delete' | 'insertText' | 'selectAll', value?: string): void {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- the one way to edit a field or editor as typing does (undo, input events)
  doc.execCommand(command, false, value);
}

export interface TextMenuActions {
  readonly copyText: (text: string) => Promise<boolean>;
  /** Absent: the platform cannot read the clipboard (no Paste item). */
  readonly readClipboardText?: (() => Promise<string | null>) | undefined;
  readonly t: (key: TextMenuKey) => CopyText;
}

export type TextMenuKey =
  'shell.textMenu.cut' | 'shell.textMenu.copy' | 'shell.textMenu.paste' | 'shell.textMenu.selectAll';

/** The menu's items for `target`: Copy for selected text; Cut, Copy, Paste and Select all in a field or editor. */
export function textMenuItems(target: TextMenuTarget | null, actions: TextMenuActions): readonly MenuItemSpec[] {
  if (target === null) return [];
  const { t } = actions;
  const copy: MenuItemSpec = {
    id: 'copy',
    label: t('shell.textMenu.copy'),
    chord: 'Mod+C',
    disabled: target.selected === '',
    onSelect: () => {
      // Started inside the click (the gesture), before anything else.
      void actions.copyText(target.selected);
    },
  };
  if (target.kind === 'selection') return [copy];

  const doc = target.element.ownerDocument;
  const editable = target.kind === 'editor' || target.editable;
  const readClipboard = actions.readClipboardText;
  const fieldEmpty = target.kind === 'field' && target.element.value === '';
  return [
    {
      id: 'cut',
      label: t('shell.textMenu.cut'),
      chord: 'Mod+X',
      disabled: !editable || target.selected === '',
      onSelect: () => {
        void actions.copyText(target.selected);
        restore(target);
        edit(doc, 'delete');
      },
    },
    copy,
    {
      id: 'paste',
      label: t('shell.textMenu.paste'),
      chord: 'Mod+V',
      disabled: !editable || readClipboard === undefined,
      onSelect: () => {
        void readClipboard?.().then((text) => {
          if (text === null || text === '') return;
          restore(target);
          edit(doc, 'insertText', text);
        });
      },
    },
    { id: 'sep', separator: true },
    {
      id: 'selectAll',
      label: t('shell.textMenu.selectAll'),
      chord: 'Mod+A',
      disabled: fieldEmpty,
      onSelect: () => {
        if (target.kind === 'field') {
          target.element.focus();
          target.element.select();
        } else {
          target.element.focus();
          edit(doc, 'selectAll');
        }
      },
    },
  ];
}
