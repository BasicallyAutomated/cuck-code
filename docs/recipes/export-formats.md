# Export formats

A conversation or a document leaves the app as a file. Everything happens on the device, from what the API already
answers: there is no export endpoint. The switches are `CAPABILITIES.export.conversations`,
`CAPABILITIES.export.documents` and `CAPABILITIES.export.pdf` in `config/capabilities.ts`.

| Thing        | Formats                              | Where                                         |
| ------------ | ------------------------------------ | --------------------------------------------- |
| Conversation | Markdown, JSON, PDF (the print view) | "Export…" in the conversation's More menu     |
| Document     | Markdown (as stored), HTML, PDF      | The Export button beside Delete on a document |

The visuals are library components (`ExportDialog`, `ExportFormatPicker`, `CheckboxGroup` and the print parts
`PrintLayout`, `PrintToolbar`, `PrintPage`, `PrintHeader`, `PrintMessage`, `PrintBlock`; gallery section `export`).
The glue is `src/app/export/`:

| File                               | What it does                                                                                         |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `src/app/export/formats.ts`        | The registries: `FORMAT_FILES`, `conversationFormats`, `documentFormats`, `CONVERSATION_OPTIONS`     |
| `src/app/export/conversation.ts`   | The writers: `conversationMarkdown`, `conversationJson`                                              |
| `src/app/export/load.ts`           | `loadConversationExport` (every page of the history) and the queries the dialog and print view share |
| `src/app/export/stylesheet.ts`     | `exportStylesheet`: an HTML file's CSS from the live brand tokens                                    |
| `src/app/export/use-export.tsx`    | `useConversationExport`, `useDocumentExport`: the entry points (null while a switch is off)          |
| `src/app/export/ExportDialogs.tsx` | The dialogs (a lazy chunk): load, write, hand the file to the platform                               |
| `src/app/export/PrintView.tsx`     | The print view at `paths.print(kind, id, include)`, routed outside the shell                         |

## What each format holds

- **Markdown (conversation):** the title; with "Dates and details", when it was exported and how many messages;
  then each message under a heading with its author (and time and model), its text as written (code fences and
  all), and its parts. Thinking and tool calls (input and result, in fences that nothing inside can close) come
  before the text, sources and attachments (as links) after it. References to documents, apps, pictures and calls
  are always written. Each option is offered only while the chat shows that part (`chat.thinking`,
  `chat.toolCalls`, `chat.citations`, `chat.attachments`), so an export never reveals more than the conversation.
- **JSON (conversation):** `{ kind: "conversation", version: 1, exportedAt, conversation, messages }`, the API's own
  `Conversation` and `Message` objects, complete. Bump `CONVERSATION_JSON_VERSION` when the envelope changes.
- **Markdown (document):** the body exactly as stored.
- **HTML (document):** a standalone page. markdown.worker renders it (`MarkdownClient.renderHtml`) with the same
  sanitizing pipeline as the chat, then `src/workers/markdown/html-document.ts` wraps it: title, language, and a
  stylesheet whose values are the brand's tokens as the app has them, so a rebrand changes exported files too.
- **PDF:** the browser's print pipeline, no PDF library. The dialog opens the print view; its "Save as PDF" calls
  `Platform.print`, which opens the system print dialog, where "Save as PDF" is a printer. The print stylesheet
  lives in the library (`@media print` in the print parts: light scheme on paper, no toolbar, blocks kept on one
  page, links followed by their address). The document title is the export's title, which the dialog offers as
  the file name.

Files download where the platform saves files (`Platform.saveFile`, the web). The desktop app has no `saveFile`
yet (src/platform/tauri/adapter.ts says how to add one), so its dialog copies the file's text instead. On the
desktop, Windows (WebView2) and Linux (WebKitGTK) print through `window.print()`; macOS (WKWebView) ignores it, so
the macOS app leaves `Platform.print` out and offers no PDF until a native print command is added (the adapter's
PRINTING note).

## Add a format

1. Add its id to the kind's union and list in `src/app/export/formats.ts` (and to `FORMAT_FILES` with its
   extension and MIME type when it is a file).
2. Write it: a pure function next to `conversationMarkdown`, with its own unit test in `tests/unit/export/`.
3. Add its label and description under `exporting.formats` in `src/copy/en/exporting.ts`.
4. Hand it the content in `src/app/export/ExportDialogs.tsx` (the `submit` of the kind's dialog).

## Add an option (what a conversation export includes)

Add an entry to `CONVERSATION_OPTIONS` (with the chat switch that must be on for it), its copy under
`exporting.options`, and its branch in the Markdown writer and in the print view (`src/app/export/PrintView.tsx`).

## Bulk export

A "download everything" action (Settings › Your data) is not built here: it belongs with the privacy work's data
export. It can reuse `loadConversationExport`, `conversationJson` and `ExportFormatPicker` as they are.

## Remove export

Turn a switch off to hide one entry point. To delete it all:

- `src/app/export/`, `packages/ui/src/Export/` and `packages/ui/src/CheckboxGroup/` (if nothing else uses it) with
  `pnpm component:remove` for each part;
- the `useConversationExport` lines in `src/features/chat/ConversationView.tsx`;
- `printRoutes` in `src/app/router.tsx`, `paths.print` and the print constants in `src/app/route-paths.ts`;
- `renderHtml` (the worker method, `src/workers/markdown/html-document.ts` and the client plumbing; keep
  `src/workers/markdown/html.ts` while the site uses it), `Platform.print`;
- `src/copy/en/exporting.ts`, `tests/unit/export/`, `tests/e2e/shell/export.spec.ts`, the `export` and `print`
  icons, and this group in `config/capabilities.ts`.

## Tests to add

- A writer: a unit test of its output with each option on and off (`tests/unit/export/conversation.test.ts`).
- An entry point: on and off, pinned with `withSwitches` (`tests/unit/export/export-dialogs.test.tsx`,
  `tests/unit/export/export-off.test.tsx`).
- The flow in a browser: `tests/e2e/shell/export.spec.ts` (download, the print view, axe).

**Done when:** `pnpm verify` is green.
