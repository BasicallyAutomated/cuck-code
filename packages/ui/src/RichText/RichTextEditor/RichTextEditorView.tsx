/**
 * The rich-text editor itself (the lazy chunk ./RichTextEditor.tsx loads; the props' JSDoc in ../../types.ts is the
 * API). It composes the library's parts around a Tiptap editor it creates and destroys itself:
 *
 *  - Loading: the value goes through `format.parse` (markdown: the app's worker) and the editor is created with the
 *    result. A value that changes from outside (a reload, a restored version) creates it again; the editor's own
 *    changes never do (it knows the value it last wrote). A parse that fails opens the source view with a notice.
 *  - Writing back: every change serialises the document synchronously (`format.serialize`), so `onChange` always
 *    carries what is on screen and an unmount can never lose the last keystrokes.
 *  - The textbox: role `textbox`, `aria-multiline`, named by `label`, with the shortcuts in `aria-keyshortcuts`;
 *    Alt+F10 moves to the toolbar (one tab stop, arrows rove) and Escape there comes back.
 *  - "/" and "@" (./suggestions.ts) keep focus in the text: the open list is the textbox's `aria-activedescendant`.
 *  - Links: Mod+K or the toolbar's Link opens RichTextLinkEditor at the selection; Mod+click opens a link through
 *    `onOpenLink` (a plain click never navigates).
 *  - Images: ./upload.ts (drop, paste, the picker) and ./node-views.tsx (loading through `images.load`).
 *  - Paste: ./paste-html.ts and ./paste.ts clean what comes in; markdown pasted as plain text becomes rich.
 *  - Citations (`citations`): parsed footnote citations become `citation` nodes (../format/citations.ts); "Cite a
 *    source" opens ./CitationDialog.tsx and inserts one at the selection.
 *  - Collaboration seam (Wave 5G): `collaboration.extensions` (a y-prosemirror binding) own the document; the
 *    editor then never replaces it from `value` and leaves undo to the binding.
 */
import { Editor, Extension, posToDOMRect, type AnyExtension, type JSONContent, type Range } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { t } from '../../adapters/strings.ts';
import { matchesChord, parseChord, toAriaKeyShortcuts } from '../../lib/keyboard.ts';
import { EMPTY_RICH_TEXT_DOC, RICH_TEXT_BLOCKS, RICH_TEXT_MARKS, type RichTextDocJson } from '../../lib/rich-text.ts';
import type {
  MentionCandidate,
  RichTextActionContext,
  RichTextContent,
  RichTextEditorProps,
  RichTextFormat,
  RichTextSlashCommand,
  RichTextSourceEditorProps,
  RichTextToolbarContext,
  RichTextToolbarItem,
  RichTextToolbarItemState,
  RichTextView,
} from '../../types.ts';
import { useAnnounce } from '../../Announcer/useAnnounce.ts';
import { Callout } from '../../Callout/Callout.tsx';
import { MentionSuggest } from '../../Chat/MentionSuggest/MentionSuggest.tsx';
import { mentionOptionId } from '../../Chat/MentionSuggest/mention.ts';
import { suggestionOptionId } from '../../Chat/SuggestionPopup/suggestion.ts';
import { EditorStatusBar } from '../../EditorStatusBar/EditorStatusBar.tsx';
import { acceptsFile } from '../../FileDropzone/files.ts';
import { cx } from '../../lib/cx.ts';
import { LAZY_PENDING } from '../../lib/lazy-pending.ts';
import { useLayoutClass } from '../../lib/layout-class.ts';
import { currentOs } from '../../lib/os.ts';
import { FieldInput } from '../../primitives/FieldBase.tsx';
import hidden from '../../primitives/visually-hidden.module.css';
import { SegmentedControl } from '../../SegmentedControl/SegmentedControl.tsx';
import { Skeleton } from '../../Skeleton/Skeleton.tsx';
import { RichTextLinkEditor } from '../RichTextLinkEditor/RichTextLinkEditor.tsx';
import { RichTextToolbar } from '../RichTextToolbar/RichTextToolbar.tsx';
import { SlashCommandMenu } from '../SlashCommandMenu/SlashCommandMenu.tsx';
import { matchSlashCommands, richTextShortcuts, richTextSlashCommands, richTextToolbar } from './commands.ts';
import { CitationDialog } from './CitationDialog.tsx';
import { buildExtensions } from './extensions.ts';
import { ImageViewStore } from './image-views.ts';
import { ImagePortals } from './node-views.tsx';
import { CITATION_NODE, liftCitations } from '../format/citations.ts';
import { toSafeHtml } from '../format/html.ts';
import { toMarkdown } from '../format/markdown.ts';
import { cleanPastedHtml } from './paste-html.ts';
import { cleanPastedSlice } from './paste.ts';
import { exitSuggestions, suggestionsExtension, type ActiveSuggestion } from './suggestions.ts';
import { addPlaceholder, removePlaceholder, settlePlaceholder, uploadExtension } from './upload.ts';
import styles from './RichTextEditor.module.css';

/** Most people "@" lists at once. */
const MAX_MENTIONS = 8;

const ALL_MARKS = [...RICH_TEXT_MARKS];
const ALL_BLOCKS = [...RICH_TEXT_BLOCKS];

/** The marks a keyboard shortcut toggles, and what to call them when announcing it. */
const ANNOUNCED_MARKS: Readonly<Record<string, string>> = {
  bold: 'bold',
  italic: 'italic',
  strike: 'strike',
  code: 'code',
};

interface Loaded {
  /** Bumped for every document loaded into a new editor. */
  readonly generation: number;
  readonly content: RichTextContent;
}

interface LinkEditing {
  readonly href: string;
  readonly range: Range;
}

/** A parsed document with its footnote citations as citation nodes (when citations are on). */
const withCitations = (content: RichTextContent, citations: boolean): RichTextContent =>
  citations && content.kind === 'doc' ? { kind: 'doc', doc: liftCitations(content.doc) } : content;

/** A virtual element at a range of the editor (the popups' anchor). */
const rangeAnchor = (editor: Editor, range: Range) => () => ({
  getBoundingClientRect: () => posToDOMRect(editor.view, range.from, range.to),
});

export default function RichTextEditorView({
  label,
  value,
  onChange,
  format,
  marks = ALL_MARKS,
  blocks = ALL_BLOCKS,
  toolbar,
  slashCommands,
  mentions,
  images,
  onOpenLink,
  citations = false,
  extensions: extraExtensions,
  collaboration,
  sourceEditor,
  view: viewProp,
  defaultView = 'rich',
  onViewChange,
  placeholder,
  readOnly = false,
  variant = 'document',
  onSubmit,
  saveState,
  onRetrySave,
  actions,
  onEditor,
  textRef,
  ref,
}: RichTextEditorProps) {
  const announce = useAnnounce();
  const os = currentOs();
  const composer = variant === 'composer';

  // ── the view (rich text or source) ────────────────────────────────────────────────────────────
  const [ownView, setOwnView] = useState<RichTextView>(defaultView);
  const [parseFailed, setParseFailed] = useState(false);
  const view: RichTextView = sourceEditor === undefined ? 'rich' : (viewProp ?? (parseFailed ? 'source' : ownView));
  const setView = (next: RichTextView): void => {
    setOwnView(next);
    setParseFailed(false);
    onViewChange?.(next);
  };

  // ── loading the value ─────────────────────────────────────────────────────────────────────────
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  /** The value the editor's document is (last loaded or written); a different `value` came from outside. */
  const known = useRef<string | null>(null);
  const request = useRef(0);
  /** The editor while it exists (the loader updates it in place). */
  const liveEditor = useRef<Editor | null>(null);
  const formatRef = useRef(format);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    formatRef.current = format;
    onChangeRef.current = onChange;
  });
  const shared = collaboration !== undefined;

  useEffect(() => {
    if (view !== 'rich' || known.current === value) return;
    if (shared) {
      // A collaboration binding holds the document: the value is never loaded over it (its own echoes come back).
      if (known.current !== null) return;
      known.current = value;
      setLoaded({ generation: 1, content: { kind: 'html', html: '' } });
      return;
    }
    const ticket = ++request.current;
    // Empty needs no parse (a sent message's composer, a cleared document).
    const parsing: Promise<RichTextContent> =
      value === '' ? Promise.resolve({ kind: 'doc', doc: EMPTY_RICH_TEXT_DOC }) : formatRef.current.parse(value);
    parsing.then(
      (parsed) => {
        if (ticket !== request.current) return;
        known.current = value;
        const content = withCitations(parsed, citations);
        // An editor on screen takes the new document in place: focus, selection's place and undo survive.
        const live = liveEditor.current;
        if (live !== null && !live.isDestroyed) {
          live.commands.setContent(
            content.kind === 'doc' ? (content.doc as JSONContent) : cleanPastedHtml(content.html),
            {
              emitUpdate: false,
            },
          );
          return;
        }
        setLoaded((current) => ({ generation: (current?.generation ?? 0) + 1, content }));
      },
      () => {
        if (ticket !== request.current) return;
        known.current = value;
        setParseFailed(true);
        if (sourceEditor === undefined) {
          // No source view to fall back to: the text as plain paragraphs, read-only (nothing is rewritten).
          setLoaded((current) => ({
            generation: (current?.generation ?? 0) + 1,
            content: { kind: 'doc', doc: plainDoc(value) },
          }));
        }
      },
    );
  }, [value, view, shared, sourceEditor, citations]);

  // ── the editor ─────────────────────────────────────────────────────────────────────────────────
  const [editor, setEditor] = useState<Editor | null>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [imageStore] = useState(() => new ImageViewStore());
  const uploadedSources = useRef(new Set<string>());
  const [suggestion, setSuggestion] = useState<ActiveSuggestion | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [linkEditing, setLinkEditing] = useState<LinkEditing | null>(null);
  /** Where a citation goes while "Cite a source" is open. */
  const [citing, setCiting] = useState<Range | null>(null);
  const listId = useId();
  const fileInputId = useId();
  const locked = readOnly || (parseFailed && sourceEditor === undefined);

  const markSet = useMemo(() => new Set(marks), [marks]);
  const blockSet = useMemo(() => new Set(blocks), [blocks]);
  // A phone keeps one short row of tools (the items marked `compact`); every block is still in the "/" menu.
  const compactLayout = useLayoutClass() === 'compact';
  const toolbarItems = useMemo(
    () =>
      (toolbar === false ? [] : (toolbar ?? richTextToolbar())).filter(
        (item) => enabled(item, markSet, blockSet) && (!compactLayout || item.compact === true),
      ),
    [toolbar, markSet, blockSet, compactLayout],
  );
  const slashItems = useMemo(
    () =>
      slashCommands === false
        ? []
        : (slashCommands ?? richTextSlashCommands()).filter((command) => enabled(command, markSet, blockSet)),
    [slashCommands, markSet, blockSet],
  );
  const canUpload = images?.upload !== undefined && blockSet.has('image');
  const toolbarContext: RichTextToolbarContext = { canUploadImages: canUpload, history: !shared, citations };
  const visibleSlash = useMemo(
    () =>
      slashItems.filter(
        (command) => command.isAvailable?.({ canUploadImages: canUpload, history: !shared, citations }) ?? true,
      ),
    [slashItems, canUpload, shared, citations],
  );

  // What the suggestion list shows now.
  const slashMatches: readonly RichTextSlashCommand[] =
    suggestion?.kind === 'slash' ? matchSlashCommands(visibleSlash, suggestion.query) : [];
  const mentionMatches: readonly MentionCandidate[] = useMemo(() => {
    if (suggestion?.kind !== 'mention' || mentions === undefined) return [];
    const query = suggestion.query.toLocaleLowerCase();
    return mentions
      .filter((person) => person.handle.startsWith(query) || person.name.toLocaleLowerCase().includes(query))
      .slice(0, MAX_MENTIONS);
  }, [suggestion, mentions]);
  const listCount = suggestion?.kind === 'slash' ? slashMatches.length : mentionMatches.length;
  const highlighted = Math.min(activeIndex, Math.max(listCount - 1, 0));

  // Everything the editor's long-lived callbacks read: always the latest render's.
  const latest = useRef({
    suggestion,
    slashMatches,
    mentionMatches,
    highlighted,
    listCount,
    composer,
    onSubmit,
    images,
    canUpload,
    onOpenLink,
    locked,
    citations,
  });
  useEffect(() => {
    latest.current = {
      suggestion,
      slashMatches,
      mentionMatches,
      highlighted,
      listCount,
      composer,
      onSubmit,
      images,
      canUpload,
      onOpenLink,
      locked,
      citations,
    };
  });

  const announceMark = useCallback(
    (instance: Editor, mark: string, labelText: string): void => {
      announce(
        instance.isActive(mark)
          ? t('ui.richText.applied', { format: labelText })
          : t('ui.richText.removed', { format: labelText }),
      );
    },
    [announce],
  );

  // The editor's flows a command may open.
  const openLinkEditor = useCallback((instance: Editor): void => {
    if (latest.current.locked) return;
    instance.commands.extendMarkRange('link');
    const { from, to } = instance.state.selection;
    const href: unknown = instance.getAttributes('link')['href'];
    setLinkEditing({ href: typeof href === 'string' ? href : '', range: { from, to } });
  }, []);
  const pickImage = useCallback((): void => {
    fileRef.current?.click();
  }, []);
  const openCitationEditor = useCallback((instance: Editor): void => {
    if (latest.current.locked || !latest.current.citations) return;
    const { from, to } = instance.state.selection;
    setCiting({ from, to });
  }, []);
  const contextFor = useCallback(
    (instance: Editor): RichTextActionContext => ({
      editor: instance,
      openLinkEditor: () => {
        openLinkEditor(instance);
      },
      pickImage,
      openCitationEditor: () => {
        openCitationEditor(instance);
      },
    }),
    [openLinkEditor, pickImage, openCitationEditor],
  );

  const uploadFiles = useCallback(
    (instance: Editor, files: readonly File[], pos: number): void => {
      const upload = latest.current.images?.upload;
      if (upload === undefined) return;
      for (const file of files) {
        const id = `${String(Date.now())}-${Math.random().toString(36).slice(2)}`;
        addPlaceholder(instance.view, { id, pos, label: t('ui.richText.image.uploading', { name: file.name }) });
        const controller = new AbortController();
        upload(file, controller.signal).then(
          (result) => {
            if (instance.isDestroyed) return;
            if (result === null) {
              removePlaceholder(instance.view, id);
              return;
            }
            uploadedSources.current.add(result.src);
            if (settlePlaceholder(instance, id, { src: result.src, alt: altFromName(file.name), title: null })) {
              announce(t('ui.richText.image.uploaded'));
            }
          },
          () => {
            if (!instance.isDestroyed) removePlaceholder(instance.view, id);
            announce(t('ui.richText.image.uploadFailed', { name: file.name }), 'assertive');
          },
        );
      }
    },
    [announce],
  );

  const acceptsImage = useCallback((file: File): boolean => {
    const config = latest.current.images;
    if (!latest.current.canUpload || config === undefined) return false;
    if (!acceptsFile(file, config.accept ?? ['image/*'])) return false;
    return config.maxBytes === undefined || file.size <= config.maxBytes;
  }, []);

  // The shortcuts the editor handles itself (the registry's chords; Tiptap's own still work as well).
  const shortcuts = useMemo(
    () => richTextShortcuts().map((shortcut) => ({ ...shortcut, parsed: parseChord(shortcut.chord, os) })),
    [os],
  );
  const ariaShortcuts = useMemo(
    () =>
      toAriaKeyShortcuts(
        shortcuts.filter((entry) => entry.id !== 'hardBreak').map((entry) => entry.chord),
        os,
      ),
    [shortcuts, os],
  );

  const handleKey = useCallback(
    (instance: Editor, event: KeyboardEvent): boolean => {
      if (event.isComposing) return false;
      const state = latest.current;
      // Enter in the composer sends (Shift+Enter is a line break), unless a list is open.
      const submit = state.onSubmit;
      const plainEnter = event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey;
      if (state.composer && submit !== undefined && plainEnter) {
        if (state.suggestion !== null) return false;
        submit();
        return true;
      }
      const hit = shortcuts.find((entry) => matchesChord(entry.parsed, event));
      if (hit === undefined) return false;
      if (hit.id === 'toolbar') {
        const target = toolbarRef.current?.querySelector<HTMLElement>('[tabindex="0"]');
        if (target === null || target === undefined) return false;
        target.focus();
        return true;
      }
      if (state.locked) return false;
      const chain = instance.chain().focus();
      switch (hit.id) {
        case 'bold':
        case 'italic':
        case 'strike':
        case 'code': {
          const mark = ANNOUNCED_MARKS[hit.id] ?? hit.id;
          if (instance.schema.marks[mark] === undefined) return false;
          chain.toggleMark(mark).run();
          announceMark(instance, mark, hit.label);
          return true;
        }
        case 'link':
          if (instance.schema.marks['link'] === undefined) return false;
          openLinkEditor(instance);
          return true;
        case 'heading1':
        case 'heading2':
        case 'heading3':
          if (instance.schema.nodes['heading'] === undefined) return false;
          return chain.toggleNode('heading', 'paragraph', { level: Number(hit.id.slice(-1)) }).run();
        case 'paragraph':
          return chain.setNode('paragraph').run();
        case 'bulletList':
          if (instance.schema.nodes['bulletList'] === undefined) return false;
          return chain.toggleList('bulletList', 'listItem').run();
        case 'orderedList':
          if (instance.schema.nodes['orderedList'] === undefined) return false;
          return chain.toggleList('orderedList', 'listItem').run();
        case 'blockquote':
          if (instance.schema.nodes['blockquote'] === undefined) return false;
          return chain.toggleWrap('blockquote').run();
        case 'codeBlock':
          if (instance.schema.nodes['codeBlock'] === undefined) return false;
          return chain.toggleNode('codeBlock', 'paragraph').run();
        default:
          // Undo, redo and line break: Tiptap's own keymaps.
          return false;
      }
    },
    [shortcuts, announceMark, openLinkEditor],
  );

  /** Picks the list's option `index` (the latest render's lists). */
  const pickRef = useRef<(instance: Editor, index: number) => void>(() => undefined);

  // The list keys while "/" or "@" is open (the suggestion plugin hands them over).
  const handleListKey = useCallback((instance: Editor, event: KeyboardEvent): boolean => {
    const state = latest.current;
    if (state.suggestion === null || event.isComposing) return false;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (state.listCount === 0) return false;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActiveIndex((state.highlighted + step + state.listCount) % state.listCount);
        return true;
      }
      case 'Enter':
      case 'Tab': {
        if (state.listCount === 0 || event.shiftKey) return false;
        pickRef.current(instance, state.highlighted);
        return true;
      }
      case 'Escape':
        exitSuggestions(instance.view);
        return true;
      default:
        return false;
    }
  }, []);

  useEffect(() => {
    pickRef.current = (instance, index) => {
      const state = latest.current;
      const active = state.suggestion;
      if (active === null) return;
      if (active.kind === 'slash') {
        const command = state.slashMatches[index];
        if (command === undefined) return;
        instance.chain().focus().deleteRange(active.range).run();
        command.run(contextFor(instance));
      } else {
        const person = state.mentionMatches[index];
        if (person === undefined) return;
        instance.chain().focus().insertContentAt(active.range, `@${person.handle} `).run();
      }
      exitSuggestions(instance.view);
    };
  });

  // The editor: created for each loaded document (and for a different schema), destroyed with it.
  const schemaKey =
    [...markSet].join() +
    '|' +
    [...blockSet].join() +
    '|' +
    String(placeholder) +
    '|' +
    String(shared) +
    '|' +
    String(citations);
  const extensionsRef = useRef({ extraExtensions, collaboration });
  /** The caller's ref to the text element (assigned when the editor is created and gone). */
  const textRefRef = useRef(textRef);
  useEffect(() => {
    textRefRef.current = textRef;
  });
  useEffect(() => {
    extensionsRef.current = { extraExtensions, collaboration };
  });
  useLayoutEffect(() => {
    const mount = mountRef.current;
    if (mount === null || loaded === null || view !== 'rich') return undefined;
    let instance: Editor | null = null;
    const keyPlugin = Extension.create({
      name: 'richTextKeys',
      priority: 1000,
      addProseMirrorPlugins: () => [
        new Plugin({
          key: new PluginKey('richTextKeys'),
          props: {
            handleKeyDown: (_view, event) => (instance === null ? false : handleKey(instance, event)),
            handleClick: (_view, _pos, event) => {
              const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
              if (anchor === null) return false;
              event.preventDefault();
              const href = anchor.getAttribute('href') ?? '';
              const open = latest.current.onOpenLink;
              if (open !== undefined && (event.metaKey || event.ctrlKey || latest.current.locked)) open(href);
              return latest.current.locked;
            },
            handleDOMEvents: {
              // A middle click on a link would open it in a new tab: never.
              auxclick: (_view, event) => {
                if (event.target instanceof Element && event.target.closest('a[href]') !== null) event.preventDefault();
                return false;
              },
            },
            handlePaste: (_view, event) => {
              if (instance === null) return false;
              const data = event.clipboardData;
              if (data === null || data.types.includes('text/html') || data.files.length > 0) return false;
              const parsing = formatRef.current.parsePastedText?.(data.getData('text/plain'));
              if (parsing === undefined || parsing === null) return false;
              const target = instance;
              const before = target.state.doc;
              const { from, to } = target.state.selection;
              parsing.then(
                (parsed) => {
                  if (target.isDestroyed) return;
                  const doc = latest.current.citations ? liftCitations(parsed) : parsed;
                  const content = doc.content ?? [];
                  const range = target.state.doc.eq(before) ? { from, to } : target.state.selection;
                  target
                    .chain()
                    .focus()
                    .insertContentAt(range, [...content] as JSONContent[])
                    .run();
                },
                () => {
                  if (!target.isDestroyed)
                    target.chain().focus().insertContentAt({ from, to }, data.getData('text/plain')).run();
                },
              );
              return true;
            },
          },
        }),
      ],
    });
    const { extraExtensions: extra, collaboration: binding } = extensionsRef.current;
    const extensions: AnyExtension[] = [
      ...buildExtensions({
        marks: markSet,
        blocks: blockSet,
        placeholder,
        taskLabel: (text, checked) =>
          checked
            ? t('ui.richText.task.done', { text: text === '' ? t('ui.richText.task.empty') : text })
            : t('ui.richText.task.notDone', { text: text === '' ? t('ui.richText.task.empty') : text }),
        rawLabel: t('ui.richText.raw'),
        mathLabel: t('ui.richText.math'),
        history: binding === undefined,
        imageView: imageStore.nodeView,
        ...(citations
          ? { citationName: (number: string, title: string) => t('ui.richText.citation.name', { number, title }) }
          : {}),
      }),
      keyPlugin,
      suggestionsExtension({
        slash: slashItems.length > 0,
        mention: mentions !== undefined,
        bridge: {
          onChange: (next) => {
            setSuggestion(next);
            if (next === null) setActiveIndex(0);
          },
          onKeyDown: (event) => (instance === null ? false : handleListKey(instance, event)),
        },
      }),
      uploadExtension({
        accepts: acceptsImage,
        upload: (files, pos) => {
          if (instance !== null) uploadFiles(instance, files, pos);
        },
        placeholderClass: styles['upload'] ?? '',
      }),
      ...(extra ?? []),
      ...(binding?.extensions ?? []),
    ];
    const content = loaded.content;
    instance = new Editor({
      element: mount,
      extensions,
      content:
        binding !== undefined
          ? ''
          : content.kind === 'doc'
            ? (content.doc as JSONContent)
            : cleanPastedHtml(content.html),
      editable: !locked,
      injectCSS: false,
      enableContentCheck: false,
      editorProps: {
        transformPastedHTML: cleanPastedHtml,
        transformPasted: (slice) => cleanPastedSlice(slice),
      },
      onUpdate: ({ editor: updated, transaction }) => {
        // Only an edit writes the value (Tiptap also reports updates that change nothing, e.g. `setEditable`).
        if (!transaction.docChanged) return;
        const out = serializerOf(formatRef.current)(updated.getJSON() as RichTextDocJson);
        known.current = out;
        onChangeRef.current(out);
      },
    });
    setEditor(instance);
    liveEditor.current = instance;
    if (textRefRef.current !== undefined) textRefRef.current.current = instance.view.dom;
    onEditor?.(instance);
    const created = instance;
    return () => {
      liveEditor.current = null;
      if (textRefRef.current !== undefined) textRefRef.current.current = null;
      created.destroy();
      mount.replaceChildren();
      setEditor(null);
      onEditor?.(null);
    };
    // The editor is rebuilt for a new document or schema only; everything else reaches it through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reason: rebuilding on every prop change would lose the selection and history
  }, [loaded, view, schemaKey]);

  // Editable follows `readOnly` without a rebuild.
  useEffect(() => {
    // Without emitting an update: Tiptap otherwise reports one, which would write the value back unchanged-but-dirty.
    if (editor !== null && editor.isEditable === locked) editor.setEditable(!locked, false);
  }, [editor, locked]);

  // The textbox's attributes (its name, its state, the list it drives).
  const listProps =
    suggestion !== null && listCount > 0
      ? {
          'aria-controls': listId,
          'aria-activedescendant':
            suggestion.kind === 'mention'
              ? mentionOptionId(listId, highlighted)
              : suggestionOptionId(listId, highlighted),
          'aria-autocomplete': 'list',
        }
      : {};
  const attributes: Record<string, string> = {
    role: 'textbox',
    'aria-multiline': 'true',
    'aria-label': label,
    'aria-readonly': String(locked),
    ...(locked ? {} : { 'aria-keyshortcuts': ariaShortcuts }),
    spellcheck: 'true',
    class: cx(styles['surface'], composer && styles['surface-composer']) ?? '',
    'data-rich-text-content': '',
    ...(composer && onSubmit !== undefined ? { enterkeyhint: 'send' } : {}),
    ...listProps,
  };
  const attributesKey = JSON.stringify(attributes);
  useEffect(() => {
    if (editor === null || editor.isDestroyed) return;
    editor.setOptions({ editorProps: { ...editor.options.editorProps, attributes } });
    // Only when they change (the object is new every render).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reason: keyed by the attributes' serialised form
  }, [editor, attributesKey]);

  // The toolbar's live state and the counts follow every transaction (each makes a new editor state).
  const editorState = useSyncExternalStore(
    useCallback(
      (listener: () => void) => {
        if (editor === null) return () => undefined;
        editor.on('transaction', listener);
        return () => {
          editor.off('transaction', listener);
        };
      },
      [editor],
    ),
    () => (editor === null || editor.isDestroyed ? null : editor.state),
    () => null,
  );
  const visibleItems =
    editor === null ? toolbarItems : toolbarItems.filter((item) => item.isVisible?.(editor, toolbarContext) ?? true);
  const itemState: Record<string, RichTextToolbarItemState> = {};
  if (editor !== null && editorState !== null) {
    for (const item of visibleItems) {
      itemState[item.id] = {
        ...(item.isActive === undefined ? {} : { pressed: item.isActive(editor) }),
        ...(item.isEnabled === undefined || item.isEnabled(editor) ? {} : { disabled: true }),
      };
    }
  }
  const plainText = view === 'source' || editor === null ? value : editor.getText({ blockSeparator: '\n\n' });

  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        editor?.commands.focus();
      },
    }),
    [editor],
  );

  const runItem = (item: RichTextToolbarItem): void => {
    if (editor === null || locked) return;
    item.run(contextFor(editor));
  };

  const closeLinkEditor = (): void => {
    setLinkEditing(null);
    editor?.commands.focus();
  };

  const surface = (
    <div className={cx(styles['frame'], composer && styles['frame-composer'])}>
      {loaded === null ? (
        <div
          className={styles['loading']}
          {...LAZY_PENDING}
          aria-busy="true"
          aria-label={t('ui.richText.loading')}
          role="status"
        >
          <Skeleton lines={composer ? 1 : 4} />
        </div>
      ) : null}
      <div ref={mountRef} className={styles['mount']} />
    </div>
  );

  return (
    <div
      className={cx(styles['editor'], composer && styles['editor-composer'])}
      data-ui="rich-text-editor"
      role="group"
      aria-label={label}
    >
      {sourceEditor !== undefined && !composer ? (
        <div className={styles['header']}>
          <SegmentedControl
            label={t('ui.richText.view.label')}
            value={view}
            options={[
              { value: 'rich', label: t('ui.richText.view.rich') },
              { value: 'source', label: format.sourceLabel },
            ]}
            onChange={(next) => {
              // Leaving the source: its text is loaded again (the skeleton shows meanwhile).
              if (next === 'rich') {
                known.current = null;
                setLoaded(null);
              }
              setView(next);
            }}
          />
        </div>
      ) : null}
      {parseFailed ? <Callout tone="warning">{t('ui.richText.parseFailed')}</Callout> : null}
      {view === 'rich' && !locked && visibleItems.length > 0 ? (
        <RichTextToolbar
          ref={toolbarRef}
          label={t('ui.richText.toolbar')}
          items={visibleItems}
          state={itemState}
          onRun={runItem}
          onEscape={() => {
            editor?.commands.focus();
          }}
        />
      ) : null}
      {view === 'rich'
        ? surface
        : sourceEditor !== undefined && (
            <SourceView
              editor={sourceEditor}
              label={label}
              value={value}
              onChange={(next) => {
                known.current = null;
                onChange(next);
              }}
              readOnly={readOnly}
              placeholder={placeholder}
            />
          )}
      {canUpload ? (
        <FieldInput
          ref={fileRef}
          id={fileInputId}
          type="file"
          tabIndex={-1}
          aria-hidden="true"
          accept={(images.accept ?? ['image/*']).join(',')}
          className={hidden['visually-hidden']}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            const accepted = files.filter(acceptsImage);
            for (const file of files)
              if (!accepted.includes(file)) announce(t('ui.richText.image.rejected', { name: file.name }));
            if (editor !== null && accepted.length > 0) uploadFiles(editor, accepted, editor.state.selection.from);
          }}
        />
      ) : null}
      {composer ? null : (
        <EditorStatusBar
          text={plainText}
          {...(saveState === undefined ? {} : { saveState })}
          {...(onRetrySave === undefined ? {} : { onRetry: onRetrySave })}
          actions={actions}
        />
      )}
      {editor !== null && blockSet.has('image') ? (
        <ImagePortals
          store={imageStore}
          load={images?.load}
          autoLoad={(src) => uploadedSources.current.has(src) || (images?.autoLoad?.(src) ?? false)}
        />
      ) : null}
      {editor !== null && suggestion?.kind === 'slash' ? (
        <SlashCommandMenu
          open
          commands={slashMatches}
          activeIndex={highlighted}
          listId={listId}
          onSelect={(command) => {
            const index = slashMatches.indexOf(command);
            if (index >= 0) pickRef.current(editor, index);
          }}
          onClose={() => {
            exitSuggestions(editor.view);
          }}
          anchor={() => ({
            getBoundingClientRect: () =>
              suggestion.rect() ?? posToDOMRect(editor.view, suggestion.range.from, suggestion.range.to),
          })}
        />
      ) : null}
      {editor !== null && suggestion?.kind === 'mention' ? (
        <MentionSuggest
          open={mentionMatches.length > 0}
          candidates={mentionMatches}
          activeIndex={highlighted}
          listId={listId}
          onSelect={(person) => {
            const index = mentionMatches.indexOf(person);
            if (index >= 0) pickRef.current(editor, index);
          }}
          onClose={() => {
            exitSuggestions(editor.view);
          }}
          anchor={rangeAnchor(editor, suggestion.range)}
        />
      ) : null}
      {editor !== null && linkEditing !== null ? (
        <RichTextLinkEditor
          open
          anchor={rangeAnchor(editor, linkEditing.range)}
          href={linkEditing.href}
          onApply={(href) => {
            const { from, to } = linkEditing.range;
            if (from === to) {
              editor
                .chain()
                .focus()
                .insertContentAt(from, { type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] })
                .run();
            } else {
              editor
                .chain()
                .focus()
                .setTextSelection(linkEditing.range)
                .extendMarkRange('link')
                .setLink({ href })
                .run();
            }
            setLinkEditing(null);
          }}
          {...(linkEditing.href === ''
            ? {}
            : {
                onRemove: () => {
                  editor.chain().focus().setTextSelection(linkEditing.range).extendMarkRange('link').unsetLink().run();
                  setLinkEditing(null);
                },
              })}
          {...(onOpenLink === undefined ? {} : { onOpen: onOpenLink })}
          onClose={closeLinkEditor}
        />
      ) : null}
      {editor !== null && citing !== null ? (
        <CitationDialog
          onSubmit={(source) => {
            editor
              .chain()
              .focus()
              .insertContentAt(citing.to, { type: CITATION_NODE, attrs: { label: '', ...source } })
              .run();
            // The editor numbered it (by its place among the sources): announce that number.
            let number = '';
            editor.state.doc.descendants((node) => {
              if (number === '' && node.type.name === CITATION_NODE && node.attrs['url'] === source.url) {
                number = String(node.attrs['label'] ?? '');
              }
            });
            announce(t('ui.richText.citation.inserted', { number }));
            setCiting(null);
          }}
          onClose={() => {
            setCiting(null);
            editor.commands.focus();
          }}
        />
      ) : null}
    </div>
  );
}

/** The source view: the caller's editor for the value as text (a component, so its handlers are event-time code). */
function SourceView({
  editor,
  ...props
}: RichTextSourceEditorProps & { readonly editor: (props: RichTextSourceEditorProps) => ReactNode }) {
  return <div className={styles['source']}>{editor(props)}</div>;
}

/** A format's serialiser: its own, or the built-in one for its id (markdown, HTML). */
function serializerOf(format: RichTextFormat): (doc: RichTextDocJson) => string {
  if (format.serialize !== undefined) return format.serialize;
  if (format.id === 'html') return toSafeHtml;
  return (doc) => toMarkdown(doc, format.markdownOptions);
}

/** Is this registry entry's mark or block enabled? */
function enabled(
  entry: { readonly requires?: string },
  markSet: ReadonlySet<string>,
  blockSet: ReadonlySet<string>,
): boolean {
  return entry.requires === undefined || markSet.has(entry.requires) || blockSet.has(entry.requires);
}

/** Text as plain paragraphs (nothing parsed): the read-only fallback when a value cannot be read. */
function plainDoc(text: string): RichTextDocJson {
  const paragraphs = text.split(/\n{2,}/).filter((part) => part.trim() !== '');
  return {
    type: 'doc',
    content:
      paragraphs.length === 0
        ? [{ type: 'paragraph' }]
        : paragraphs.map((part) => ({ type: 'paragraph', content: [{ type: 'text', text: part }] })),
  };
}

/** An image's alt text from its file name ("site-plan.png" → "site-plan"). */
function altFromName(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}
