/**
 * The rich-text editor's command registries: the toolbar items, the "/" menu's blocks and the keyboard shortcuts.
 * Plain data with `run` functions over the editor (no Tiptap import at run time: the editor itself stays in its
 * lazy chunk), so a team adds, removes or reorders commands by passing its own list:
 *
 *   <RichTextEditor toolbar={[...richTextToolbar().filter((item) => item.id !== 'table'), myItem]} … />
 *
 * Chords use the app's chord syntax (src/lib/keyboard.ts), never Shift with a digit or punctuation (layouts disagree
 * on what it types). Tiptap's own extension shortcuts (Mod-Shift-7/8/9 for lists and the like) keep working too;
 * these are the ones the toolbar, `aria-keyshortcuts` and the keyboard-shortcuts help name.
 */
import type {} from '@tiptap/extension-blockquote';
import type {} from '@tiptap/extension-bold';
import type {} from '@tiptap/extension-code';
import type {} from '@tiptap/extension-code-block';
import type {} from '@tiptap/extension-heading';
import type {} from '@tiptap/extension-horizontal-rule';
import type {} from '@tiptap/extension-italic';
import type {} from '@tiptap/extension-link';
import type {} from '@tiptap/extension-list';
import type {} from '@tiptap/extension-strike';
import type {} from '@tiptap/extension-table';
import type {} from '@tiptap/extensions';
import { t } from '../../adapters/strings.ts';
import type { CopyText } from '../../strings/copy-text.ts';
import type {
  RichTextActionContext,
  RichTextShortcut,
  RichTextSlashCommand,
  RichTextToolbarItem,
} from '../../types.ts';

type Editor = RichTextActionContext['editor'];

const inTable = (editor: Editor): boolean => editor.isActive('table');
const inCode = (editor: Editor): boolean => editor.isActive('codeBlock') || editor.isActive('mathBlock');

/**
 * The default keyboard shortcuts, by command id (the toolbar items and the help list use them). A function, like
 * the other registries: labels come from the catalog in the current language each time.
 */
export const richTextShortcuts = (): readonly RichTextShortcut[] => [
  { id: 'bold', chord: 'Mod+B', label: t('ui.richText.item.bold') },
  { id: 'italic', chord: 'Mod+I', label: t('ui.richText.item.italic') },
  { id: 'strike', chord: 'Mod+Shift+X', label: t('ui.richText.item.strike') },
  { id: 'code', chord: 'Mod+E', label: t('ui.richText.item.code') },
  { id: 'link', chord: 'Mod+K', label: t('ui.richText.item.link') },
  { id: 'heading1', chord: 'Mod+Alt+1', label: t('ui.richText.item.heading1') },
  { id: 'heading2', chord: 'Mod+Alt+2', label: t('ui.richText.item.heading2') },
  { id: 'heading3', chord: 'Mod+Alt+3', label: t('ui.richText.item.heading3') },
  { id: 'paragraph', chord: 'Mod+Alt+0', label: t('ui.richText.item.paragraph') },
  { id: 'bulletList', chord: 'Mod+Shift+L', label: t('ui.richText.item.bulletList') },
  { id: 'orderedList', chord: 'Mod+Shift+O', label: t('ui.richText.item.orderedList') },
  { id: 'blockquote', chord: 'Mod+Shift+B', label: t('ui.richText.item.blockquote') },
  { id: 'codeBlock', chord: 'Mod+Alt+C', label: t('ui.richText.item.codeBlock') },
  { id: 'hardBreak', chord: 'Shift+Enter', label: t('ui.richText.item.hardBreak') },
  { id: 'undo', chord: 'Mod+Z', label: t('ui.richText.item.undo') },
  { id: 'redo', chord: 'Mod+Shift+Z', label: t('ui.richText.item.redo') },
  { id: 'toolbar', chord: 'Alt+F10', label: t('ui.richText.focusToolbar') },
];

const chordOf = (id: string): string | undefined => richTextShortcuts().find((entry) => entry.id === id)?.chord;

/** Runs a command chain that starts by focusing the editor (a toolbar click hands the caret back to the text). */
const chain = (editor: Editor) => editor.chain().focus();

const withShortcut = (item: RichTextToolbarItem): RichTextToolbarItem => {
  const chord = chordOf(item.id);
  return chord === undefined ? item : { ...item, shortcut: chord };
};

/** The default toolbar, in order. Groups: text, blocks, insert, table (only inside a table), history. */
export function richTextToolbar(): readonly RichTextToolbarItem[] {
  const items: RichTextToolbarItem[] = [
    {
      id: 'bold',
      compact: true,
      group: 'text',
      label: t('ui.richText.item.bold'),
      icon: 'bold',
      requires: 'bold',
      run: ({ editor }) => chain(editor).toggleBold().run(),
      isActive: (editor) => editor.isActive('bold'),
      isEnabled: (editor) => !inCode(editor),
    },
    {
      id: 'italic',
      compact: true,
      group: 'text',
      label: t('ui.richText.item.italic'),
      icon: 'italic',
      requires: 'italic',
      run: ({ editor }) => chain(editor).toggleItalic().run(),
      isActive: (editor) => editor.isActive('italic'),
      isEnabled: (editor) => !inCode(editor),
    },
    {
      id: 'strike',
      group: 'text',
      label: t('ui.richText.item.strike'),
      icon: 'strikethrough',
      requires: 'strike',
      run: ({ editor }) => chain(editor).toggleStrike().run(),
      isActive: (editor) => editor.isActive('strike'),
      isEnabled: (editor) => !inCode(editor),
    },
    {
      id: 'code',
      group: 'text',
      label: t('ui.richText.item.code'),
      icon: 'code',
      requires: 'code',
      run: ({ editor }) => chain(editor).toggleCode().run(),
      isActive: (editor) => editor.isActive('code'),
      isEnabled: (editor) => !inCode(editor),
    },
    {
      id: 'link',
      compact: true,
      group: 'text',
      label: t('ui.richText.item.link'),
      icon: 'link',
      requires: 'link',
      run: ({ openLinkEditor }) => {
        openLinkEditor();
      },
      isActive: (editor) => editor.isActive('link'),
      isEnabled: (editor) => !inCode(editor),
    },
    {
      id: 'heading1',
      group: 'blocks',
      label: t('ui.richText.item.heading1'),
      icon: 'heading1',
      requires: 'heading',
      run: ({ editor }) => chain(editor).toggleHeading({ level: 1 }).run(),
      isActive: (editor) => editor.isActive('heading', { level: 1 }),
    },
    {
      id: 'heading2',
      group: 'blocks',
      label: t('ui.richText.item.heading2'),
      icon: 'heading2',
      requires: 'heading',
      run: ({ editor }) => chain(editor).toggleHeading({ level: 2 }).run(),
      isActive: (editor) => editor.isActive('heading', { level: 2 }),
    },
    {
      id: 'heading3',
      group: 'blocks',
      label: t('ui.richText.item.heading3'),
      icon: 'heading3',
      requires: 'heading',
      run: ({ editor }) => chain(editor).toggleHeading({ level: 3 }).run(),
      isActive: (editor) => editor.isActive('heading', { level: 3 }),
    },
    {
      id: 'bulletList',
      compact: true,
      group: 'blocks',
      label: t('ui.richText.item.bulletList'),
      icon: 'list',
      requires: 'bulletList',
      run: ({ editor }) => chain(editor).toggleBulletList().run(),
      isActive: (editor) => editor.isActive('bulletList'),
    },
    {
      id: 'orderedList',
      compact: true,
      group: 'blocks',
      label: t('ui.richText.item.orderedList'),
      icon: 'listOrdered',
      requires: 'orderedList',
      run: ({ editor }) => chain(editor).toggleOrderedList().run(),
      isActive: (editor) => editor.isActive('orderedList'),
    },
    {
      id: 'taskList',
      compact: true,
      group: 'blocks',
      label: t('ui.richText.item.taskList'),
      icon: 'taskList',
      requires: 'taskList',
      run: ({ editor }) => chain(editor).toggleTaskList().run(),
      isActive: (editor) => editor.isActive('taskList'),
    },
    {
      id: 'blockquote',
      group: 'blocks',
      label: t('ui.richText.item.blockquote'),
      icon: 'quote',
      requires: 'blockquote',
      run: ({ editor }) => chain(editor).toggleBlockquote().run(),
      isActive: (editor) => editor.isActive('blockquote'),
    },
    {
      id: 'codeBlock',
      group: 'blocks',
      label: t('ui.richText.item.codeBlock'),
      icon: 'codeBlock',
      requires: 'codeBlock',
      run: ({ editor }) => chain(editor).toggleCodeBlock().run(),
      isActive: (editor) => editor.isActive('codeBlock'),
    },
    {
      id: 'table',
      group: 'insert',
      label: t('ui.richText.item.table'),
      icon: 'table',
      requires: 'table',
      run: ({ editor }) => chain(editor).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
      isEnabled: (editor) => !inTable(editor) && !inCode(editor),
    },
    {
      id: 'image',
      group: 'insert',
      label: t('ui.richText.item.image'),
      icon: 'image',
      requires: 'image',
      run: ({ pickImage }) => {
        pickImage();
      },
      isVisible: (_editor, context) => context.canUploadImages,
      isEnabled: (editor) => !inCode(editor),
    },
    {
      id: 'cite',
      group: 'insert',
      label: t('ui.richText.item.cite'),
      icon: 'note',
      run: ({ openCitationEditor }) => {
        openCitationEditor?.();
      },
      isVisible: (_editor, context) => context.citations === true,
      isEnabled: (editor) => !inCode(editor),
    },
    {
      id: 'horizontalRule',
      group: 'insert',
      label: t('ui.richText.item.horizontalRule'),
      icon: 'divider',
      requires: 'horizontalRule',
      run: ({ editor }) => chain(editor).setHorizontalRule().run(),
      isEnabled: (editor) => !inTable(editor) && !inCode(editor),
    },
    {
      id: 'mathBlock',
      group: 'insert',
      label: t('ui.richText.item.mathBlock'),
      icon: 'math',
      requires: 'mathBlock',
      run: ({ editor }) => chain(editor).setNode('mathBlock').run(),
      isActive: (editor) => editor.isActive('mathBlock'),
    },
    {
      id: 'addRow',
      compact: true,
      group: 'table',
      label: t('ui.richText.item.addRow'),
      icon: 'tableRowAdd',
      requires: 'table',
      run: ({ editor }) => chain(editor).addRowAfter().run(),
      isVisible: inTable,
    },
    {
      id: 'addColumn',
      compact: true,
      group: 'table',
      label: t('ui.richText.item.addColumn'),
      icon: 'tableColumnAdd',
      requires: 'table',
      run: ({ editor }) => chain(editor).addColumnAfter().run(),
      isVisible: inTable,
    },
    {
      id: 'deleteRow',
      compact: true,
      group: 'table',
      label: t('ui.richText.item.deleteRow'),
      icon: 'tableRowDelete',
      requires: 'table',
      run: ({ editor }) => chain(editor).deleteRow().run(),
      isVisible: inTable,
    },
    {
      id: 'deleteColumn',
      compact: true,
      group: 'table',
      label: t('ui.richText.item.deleteColumn'),
      icon: 'tableColumnDelete',
      requires: 'table',
      run: ({ editor }) => chain(editor).deleteColumn().run(),
      isVisible: inTable,
    },
    {
      id: 'deleteTable',
      compact: true,
      group: 'table',
      label: t('ui.richText.item.deleteTable'),
      icon: 'tableDelete',
      requires: 'table',
      run: ({ editor }) => chain(editor).deleteTable().run(),
      isVisible: inTable,
    },
    {
      id: 'undo',
      compact: true,
      group: 'history',
      label: t('ui.richText.item.undo'),
      icon: 'undo',
      run: ({ editor }) => chain(editor).undo().run(),
      isEnabled: (editor) => editor.can().undo(),
      isVisible: (_editor, context) => context.history,
    },
    {
      id: 'redo',
      compact: true,
      group: 'history',
      label: t('ui.richText.item.redo'),
      icon: 'redo',
      run: ({ editor }) => chain(editor).redo().run(),
      isEnabled: (editor) => editor.can().redo(),
      isVisible: (_editor, context) => context.history,
    },
  ];
  return items.map(withShortcut);
}

/** The toolbar's group names, by group id (a custom group brings its own `groupLabel`). */
export const toolbarGroupLabel = (group: string, custom: CopyText | undefined): CopyText => {
  switch (group) {
    case 'text':
      return t('ui.richText.group.text');
    case 'blocks':
      return t('ui.richText.group.blocks');
    case 'insert':
      return t('ui.richText.group.insert');
    case 'table':
      return t('ui.richText.group.table');
    case 'history':
      return t('ui.richText.group.history');
    default:
      return custom ?? t('ui.richText.toolbar');
  }
};

/** The "/" menu's default entries (blocks to turn the current line into, or to insert). */
export const richTextSlashCommands = (): readonly RichTextSlashCommand[] => [
  {
    id: 'paragraph',
    label: t('ui.richText.item.paragraph'),
    description: t('ui.richText.slash.paragraph'),
    icon: 'paragraph',
    run: ({ editor }) => chain(editor).setParagraph().run(),
  },
  {
    id: 'heading1',
    label: t('ui.richText.item.heading1'),
    description: t('ui.richText.slash.heading1'),
    icon: 'heading1',
    requires: 'heading',
    keywords: ['h1', 'title'],
    run: ({ editor }) => chain(editor).setHeading({ level: 1 }).run(),
  },
  {
    id: 'heading2',
    label: t('ui.richText.item.heading2'),
    description: t('ui.richText.slash.heading2'),
    icon: 'heading2',
    requires: 'heading',
    keywords: ['h2'],
    run: ({ editor }) => chain(editor).setHeading({ level: 2 }).run(),
  },
  {
    id: 'heading3',
    label: t('ui.richText.item.heading3'),
    description: t('ui.richText.slash.heading3'),
    icon: 'heading3',
    requires: 'heading',
    keywords: ['h3'],
    run: ({ editor }) => chain(editor).setHeading({ level: 3 }).run(),
  },
  {
    id: 'bulletList',
    label: t('ui.richText.item.bulletList'),
    description: t('ui.richText.slash.bulletList'),
    icon: 'list',
    requires: 'bulletList',
    keywords: ['ul', 'bullets'],
    run: ({ editor }) => chain(editor).toggleBulletList().run(),
  },
  {
    id: 'orderedList',
    label: t('ui.richText.item.orderedList'),
    description: t('ui.richText.slash.orderedList'),
    icon: 'listOrdered',
    requires: 'orderedList',
    keywords: ['ol', 'numbers'],
    run: ({ editor }) => chain(editor).toggleOrderedList().run(),
  },
  {
    id: 'taskList',
    label: t('ui.richText.item.taskList'),
    description: t('ui.richText.slash.taskList'),
    icon: 'taskList',
    requires: 'taskList',
    keywords: ['todo', 'checkbox'],
    run: ({ editor }) => chain(editor).toggleTaskList().run(),
  },
  {
    id: 'blockquote',
    label: t('ui.richText.item.blockquote'),
    description: t('ui.richText.slash.blockquote'),
    icon: 'quote',
    requires: 'blockquote',
    run: ({ editor }) => chain(editor).toggleBlockquote().run(),
  },
  {
    id: 'codeBlock',
    label: t('ui.richText.item.codeBlock'),
    description: t('ui.richText.slash.codeBlock'),
    icon: 'codeBlock',
    requires: 'codeBlock',
    keywords: ['pre', 'fence'],
    run: ({ editor }) => chain(editor).setCodeBlock().run(),
  },
  {
    id: 'table',
    label: t('ui.richText.item.table'),
    description: t('ui.richText.slash.table'),
    icon: 'table',
    requires: 'table',
    run: ({ editor }) => chain(editor).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: 'image',
    label: t('ui.richText.item.image'),
    description: t('ui.richText.slash.image'),
    icon: 'image',
    requires: 'image',
    keywords: ['picture', 'photo'],
    run: ({ pickImage }) => {
      pickImage();
    },
    isAvailable: (context) => context.canUploadImages,
  },
  {
    id: 'cite',
    label: t('ui.richText.item.cite'),
    description: t('ui.richText.slash.cite'),
    icon: 'note',
    keywords: ['citation', 'source', 'footnote', 'reference'],
    run: ({ openCitationEditor }) => {
      openCitationEditor?.();
    },
    isAvailable: (context) => context.citations === true,
  },
  {
    id: 'horizontalRule',
    label: t('ui.richText.item.horizontalRule'),
    description: t('ui.richText.slash.horizontalRule'),
    icon: 'divider',
    requires: 'horizontalRule',
    keywords: ['hr', 'rule', 'line'],
    run: ({ editor }) => chain(editor).setHorizontalRule().run(),
  },
  {
    id: 'mathBlock',
    label: t('ui.richText.item.mathBlock'),
    description: t('ui.richText.slash.mathBlock'),
    icon: 'math',
    requires: 'mathBlock',
    keywords: ['tex', 'latex', 'equation'],
    run: ({ editor }) => chain(editor).setNode('mathBlock').run(),
  },
];

/** The "/" entries matching what was typed after the slash (label, id or keyword, case-insensitive). */
export function matchSlashCommands(
  commands: readonly RichTextSlashCommand[],
  query: string,
): readonly RichTextSlashCommand[] {
  const needle = query.trim().toLocaleLowerCase();
  if (needle === '') return commands;
  return commands.filter(
    (command) =>
      command.label.toLocaleLowerCase().includes(needle) ||
      command.id.toLocaleLowerCase().startsWith(needle) ||
      (command.keywords ?? []).some((keyword) => keyword.startsWith(needle)),
  );
}
