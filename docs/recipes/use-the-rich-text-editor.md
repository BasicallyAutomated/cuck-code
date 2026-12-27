# Use the rich-text editor

`RichTextEditor` (`packages/ui/src/RichText`) is the template's one WYSIWYG editor, built on Tiptap's open-source core and
ProseMirror (both MIT). Documents use it (`CAPABILITIES.documents.richText`, default on), the chat canvas uses it
(`CAPABILITIES.chat.richCanvas`, default on), and the chat composer can (`CAPABILITIES.chat.richComposer`, default
off). Every one of them still stores **markdown**: switching the editor changes nothing stored, and autosave is the
same. Mail compose (later) uses it with the HTML format.

The editor is its own lazy chunk (`packages/ui/src/RichText/RichTextEditor/RichTextEditorView.tsx`, budgeted in
`config/budgets.ts`): a page loads it the first time an editor opens, and a skeleton of the same shape holds its
place meanwhile.

## Steps

1. **Render it** with a format. The app's glue is `src/app/rich-text`: the markdown format parses in the markdown
   worker (never on the main thread), images upload through `ApiClient.upload` and load through the media proxy,
   links open through the platform.

   ```tsx
   const format = useMarkdownFormat();
   const images = useRichTextImages();
   useRichTextShortcutsHelp(true); // its keys in the "?" help while it is on screen
   <RichTextEditor
     label={t('documents.document.bodyLabel')}
     value={draft.body}
     onChange={setBody}
     format={format}
     sourceEditor={markdownSourceEditor} // the "Markdown" view (omit for none)
     images={images}
     onOpenLink={(href) => openRichTextLink(platform, href)}
     saveState={saveState}
   />;
   ```

   Give it a bounded height (a flex child with a minimum size), like `DocumentEditor`. In a message field use
   `variant="composer"` with `onSubmit` inside a `ComposerField`'s `editor` slot (the chat's
   `src/features/chat/composer/RichComposerEditor.tsx` is the example).

2. **Pick what may be used** with typed props: `marks` (`bold`, `italic`, `strike`, `code`, `link`, `math`) and
   `blocks` (`heading`, `bulletList`, `orderedList`, `taskList`, `blockquote`, `codeBlock`, `horizontalRule`,
   `table`, `image`, `mathBlock`); both default to all. A toolbar item or "/" entry whose mark or block is off
   disappears with it.

3. **Change the commands** through their registries: `richTextToolbar()`, `richTextSlashCommands()` and
   `richTextShortcuts()` return the default lists; pass your own list to `toolbar` / `slashCommands` (or `false` for
   none). Phones show the toolbar items marked `compact` (the rest is in the "/" menu).

   ```tsx
   const stamp: RichTextToolbarItem = {
     id: 'stamp',
     group: 'insert',
     label: t('…'),
     icon: 'divider',
     run: ({ editor }) => editor.chain().focus().insertContent('— checked —').run(),
   };
   <RichTextEditor toolbar={[...richTextToolbar().filter((item) => item.id !== 'table'), stamp]} … />;
   ```

4. **Add an extension** (`extensions`) — an open-source `@tiptap/*` package (MIT) or your own Tiptap node or mark — and
   teach the formats about it:
   - markdown out: `createMarkdownFormat(parse, { marks: { highlight: { open: '==', close: '==' } }, nodes: {…} })`
     (`toMarkdown` in `packages/ui/src/RichText/format/markdown.ts`); an unknown node falls back to its text, never lost;
   - markdown in: the worker's `src/workers/markdown/editor-doc.ts` maps the parsed mdast to the editor's document;
     syntax it has no node for stays a `rawBlock` / `rawInline` (kept exactly as written), so add the mapping there;
   - HTML out: `toSafeHtml` (`packages/ui/src/RichText/format/html.ts`) is an allowlist: add the new tag there, or the node
     is written as its text.
     Style the new node in `RichTextEditor.module.css` with brand tokens. Never write a `style` attribute: the CSP
     (`style-src 'self'`) refuses it, and the e2e CSP test fails.

5. **Add copy** for every label in `src/copy/en/ui.ts` (`ui.richText`), and add tests (below).

## Formats

| Format   | Make it                                               | In                                                                                 | Out                                                                                                                                                                 |
| -------- | ----------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| markdown | `createMarkdownFormat(parse)` (`useMarkdownFormat()`) | GFM through the markdown worker (`MarkdownClient.toEditorDoc`)                     | `toMarkdown`: headings, bold/italic/strike, inline code, links, bullet/ordered/task lists, quotes, tables with alignment, images, code blocks, `$…$` / `$$…$$` math |
| HTML     | `createHtmlFormat()`                                  | The editor's schema parses it (only enabled nodes and marks, safe URLs, no styles) | `toSafeHtml`: allowlisted tags and attributes, http(s)/mailto links, http(s) images, escaped text                                                                   |

A custom format sets `serialize` itself. Plain text pasted into a markdown editor that reads as markdown
(`looksLikeMarkdown()`) is parsed into rich content.

### Normalisations

Markdown → editor → markdown is stable: a document already in the serialiser's form comes back byte for byte, and
anything else is rewritten once into that form and stays there (`tests/unit/rich-text/round-trip.test.ts` on
fixtures, `round-trip.property.test.ts` on thousands of generated paragraphs). What a first trip may rewrite:

- bullets become `-` (`*` for a list right after another bullet list, so the two stay apart), ordered markers `1.`
  (`1)` likewise), italic `_` (`*` inside a word), bold `**`, thematic breaks `---`, setext headings ATX (`# …`),
  indented code fenced (` ``` `), two-space hard breaks a backslash (`<br>` in headings and table cells);
- text is escaped only where it would read as syntax (`snake_case` stays); a backslash is always `\\`; `$` is
  escaped where two or more could read as math; a word character beside an emphasis delimiter that would not
  flank is written as a character reference (`&#x61;`);
- bare URLs become links (`<https://…>`), a link around bold text becomes bold text in a link;
- empty paragraphs and trailing hard breaks go; a table's first row is its header and cells are one line; a list
  mixing task and plain items splits into two lists; an empty task item is `- [ ] &#x20;` (GFM needs text after
  the box);
- raw HTML (other than `<br>`), footnotes, reference links and their definitions are kept exactly as written
  (shown as chips, edited in the Markdown view); a link or image with an unsafe URL (`javascript:`) too.

## Licensing: Pro extensions are banned

Tiptap sells "Pro" extensions (AI, comments, collaboration history, export, …) from a private registry
(`registry.tiptap.dev`). Their licence is a subscription that does not let you ship them in an app you sell, so the
template refuses them: `pnpm check:licenses` fails on any `@tiptap-pro/*` or `@tiptap-cloud/*` package, on any
`@tiptap/*` package that is not MIT, and on any lockfile or `.npmrc` line naming the private registry
(`PACKAGE_RULES` and `BANNED_REGISTRIES` in `config/licenses.ts`). Allowed:

- `@tiptap/core`, `@tiptap/pm` (ProseMirror, MIT), `@tiptap/suggestion`, `@tiptap/extensions` and the
  `@tiptap/extension-*` packages (all MIT), and their dependencies (`prosemirror-*`, `linkifyjs`, MIT);
- the collaboration extension `@tiptap/extension-collaboration` with `yjs` and `y-prosemirror` (MIT), when Wave 5G
  adds it;
- your own extensions. Need something Pro offers? Build it as an extension of your own.

New dependencies follow [licensing › adding a dependency](../licensing.md#adding-a-dependency-safely): exact pins, the
7-day release age, `pnpm licenses:gen`.

## Keyboard and accessibility

The text is a `role="textbox"` with `aria-multiline`, named by `label`, its shortcuts in `aria-keyshortcuts`. The
toolbar is one tab stop (arrows rove; Alt+F10 from the text moves there, Escape goes back). "/" and "@" keep focus in
the text (the open list is its `aria-activedescendant`). The shortcuts, in the app's chord syntax
(`richTextShortcuts()`): Mod+B, Mod+I, Mod+Shift+X (strike), Mod+E (code), Mod+K (link), Mod+Alt+1/2/3 (headings),
Mod+Alt+0 (text), Mod+Shift+L / Mod+Shift+O (lists), Mod+Shift+B (quote), Mod+Alt+C (code block), Shift+Enter (line
break), Mod+Z / Mod+Shift+Z. Tiptap's own (Mod+Shift+7/8/9 for lists) work as well.

## The source view

`sourceEditor` is a slot: `markdownSourceEditor` (`src/app/rich-text`) draws the library's `TextArea` today. Once the
coding workspace's CodeEditor lands (Wave 5), swapping it there changes every surface at once
(backlog › Rich text).

## Collaboration (Wave 5G seam)

`collaboration={{ extensions: [Collaboration.configure({ document: ydoc })] }}` attaches a y-prosemirror binding: the
editor then leaves its document and its undo history to the binding (its own undo history is off) and never loads
`value` over the shared document; `onChange` still reports markdown, so storage stays markdown. Seeding a new shared
document from the stored markdown, presence cursors and the provider are the binding owner's work (Wave 5G):
nothing of it is built here, and `@tiptap/extension-collaboration` is not a dependency yet.

## Tests to add

- A library change: the part's unit test (`packages/ui/src/RichText/**/*.test.tsx`); a format change: fixtures in
  `tests/unit/rich-text/fixtures.ts` (the canonical form, or an input and its documented normalisation) and the
  property test still green.
- A surface: its feature test pins the switch (`withSwitches`), on and off
  (`tests/unit/features/chat/rich-composer.test.tsx`).
- The gallery's `rich-text` section and its baselines.

**Done when:** `pnpm verify` is green.
