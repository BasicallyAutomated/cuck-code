# Chat: composer, capabilities and modes

The chat's composer and shortcuts, its capabilities, messenger mode, the canvas, the dev hooks and its performance and contract tests. The start: [Chat](chat.md). Overview: [Architecture](README.md).

## Composer and shortcuts

Two composers, one per kind of chat (one chat step 17): New chat (`/chat`) writes in the session composer every chat
on sessions uses (`composer/NewChatComposer.tsx` over `src/app/chat-surface/composer/ChatComposer.tsx`: the one
line, "/" commands and saved prompts, the options menu with the held choices and voice mode), and a messenger
conversation in `composer/Composer.tsx`, the messenger's only (mentions, voice notes, the reply preview). Both take
their files from `src/app/chat-surface/composer/composer-files.tsx`.

- A `ComposerField`: a pill holding the auto-growing text (up to `composerMaxHeight`) with Regenerate and the
  round Send/Stop inside at its end; it becomes a rounded card once the text wraps past one line (a
  ResizeObserver sets `data-multiline` on the pill, so the switch re-renders nothing). The text is bound to the
  conversation's draft. Drafts are kept per
  conversation (`#new` for `/chat`) in `app.v1.drafts`, written debounced (300 ms) and on `pagehide` or a hidden
  page, at most 100, never logged. A send clears the draft only when it was accepted and the user has not typed
  since.
- **Enter**: on desktop with Settings → General → "Send on Enter" (on by default), Enter sends and Shift+Enter is a
  newline. On touch devices (mobile form factor or no fine pointer) Enter is always a newline (`enterkeyhint="enter"`)
  and the button sends. A key that belongs to an input method never sends (`isComposing`, keyCode 229, and a
  composition flag for WebKit's late keydown).
- **One `ComposerAction`** switches between Send and Stop in place. Regenerate (the newest reply; one the server
  never created is retried instead) sits before it in the pill and is disabled while a reply streams. The composer re-renders
  for its own typing and at a stream's start and end, never per token.

Chat shortcuts are registered in the app-wide registry (`shortcuts.ts`), so they yield to open dialogs, menus and
popovers and to IME composition:

| Action             | Chord                                                                                   | Notes                                                                                                  |
| ------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| New chat           | `Mod+N` in the native app; `Mod+Shift+O` on the web, where Mod+N opens a browser window | `aria-keyshortcuts` on both New chat controls                                                          |
| Stop the reply     | `Escape`                                                                                | only while the open conversation streams and focus is in its thread or composer                        |
| Focus the composer | `Mod+/`                                                                                 | matches the produced character, so it works where `/` needs Shift; on the field as `aria-keyshortcuts` |

## Chat capabilities

The LLM power features are optional: each has a switch in `config/capabilities.ts › chat`. Off, its UI is absent and
its endpoints are never called (`tests/unit/features/chat/capabilities-off.test.tsx` turns every switch off). Since one
chat step 17 an assistant chat is the one chat's surface (the Code tab's projectless page, `src/app/session-chat`): the
rows below that drew the chat store's replies apply there as far as it reads them (its own tests:
`tests/unit/features/code/session-*.test.tsx`, `tests/unit/features/chat/one-chat-*.test.tsx`), and `branching` is no
longer read. The switches
are read as `CAPABILITIES.chat.<switch>`, which every build folds to its literal ([Capabilities](tabs-and-capabilities.md#capabilities)), so
an off switch removes the feature's behaviour and its code (`math` off: KaTeX leaves markdown.worker). To remove
one for good, delete what its row lists, then let the compiler point at the leftovers:

| Switch                | What it adds                                                                                                                                                                                                                        | Remove for good                                                                                                                                                                                   |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attachments`         | Attach button and FileDropzone above the composer (dragging files over it opens it), uploads with AttachmentChip progress; files in messages (AttachmentTile, Lightbox)                                                             | `src/app/chat-surface/composer/{use-attachments.ts,composer-files.tsx}`, `MessageFiles` in `timeline/parts.tsx`; `attachmentIds` on a session's send                                              |
| `editing`             | Edit on the user's messages: the composer holds the text (edit bar with Cancel); Send streams `editMessage` (a new version, a new reply)                                                                                            | `StreamManager.edit`, the edit plan, `editing` in `ui-store.ts` and `Composer`; the `editMessage` endpoint and its stream kind (`define.ts`, both backends, `STREAM_ENDPOINTS`)                   |
| `branching`           | BranchNavigator under messages with versions; a step calls `selectMessageVersion` and swaps the thread after it (`TimelineIndex.replaceFrom`)                                                                                       | `switchVersion` in `state/message-actions.ts`, the navigator in `MessageRow`; the endpoint (the mock's `BranchTable` can stay: it also backs regenerate)                                          |
| `thinking`            | ThinkingBlock above a reply (`thinking` parts; streaming, then "Thought for N seconds")                                                                                                                                             | `ReplyThinking` (`timeline/parts.tsx`) and its case in `timeline/parts-view.ts`                                                                                                                   |
| `toolCalls`           | One ToolCallCard per `tool_call` / `tool_result`                                                                                                                                                                                    | `ReplyTools` and its cases                                                                                                                                                                        |
| `citations`           | "[n]" markers in text as CitationChips (`sup[dataCite]` from `src/workers/markdown/citations.ts`), SourceList under the reply                                                                                                       | `citations.ts` and its pass in `pipeline.ts`, `MarkdownCitationsContext`, the `sup` marker renderer, `ReplySources`                                                                               |
| `feedback`            | FeedbackButtons on replies, saved with `setMessageFeedback` (applied at once, put back on failure); they mount on the newest reply, rated replies and rows the pointer or focus has been in, so scrolling stays cheap               | `rateReply`, the `feedback` prop of MessageActions in `MessageRow`; the endpoint                                                                                                                  |
| `modelPicker`         | ModelPicker in the composer (`listModels`, once per session); the choice (`modelId`) goes with send, regenerate and edit                                                                                                            | `composer/use-model.ts`, `modelId` in `ui-store.ts`; the endpoint and `modelId` in the requests                                                                                                   |
| `conversationActions` | Rename (dialog), pin, delete (useConfirm) in the list's ContextMenu and the header's More menu; pinned conversations first under "Pinned"                                                                                           | `sidebar/conversation-actions.tsx`, `RenameDialog.tsx`, the menu in `ConversationView`, `pinnedFirst` in `ConversationList`; `updateConversation`, `deleteConversation`                           |
| `search`              | A search field above the list; its words (debounced 300 ms, never logged) filter the list on the server (`q`)                                                                                                                       | the field and `useDebounced` in `ConversationList`, `q` in `conversationsQueryOptions` and `ConversationListQuery`                                                                                |
| `math`                | `$…$` / `$$…$$` typeset by KaTeX as MathML in markdown.worker (`src/workers/markdown/math.ts`; no CSS, no inline styles: CSP-safe)                                                                                                  | `math.ts`, the math syntax and pass in `pipeline.ts`, `MATH_TAGS` in `schema.ts`, the MathML renderers in `adapter.ts`; the `katex`, `micromark-extension-math`, `mdast-util-math` deps           |
| `diagrams`            | Off by default: a Mermaid fence is a code block labelled "Diagram" (drawing it is not built: backlog)                                                                                                         | the label in `MarkdownCode` (`elements.tsx`) and `markdown.diagram`                                                                                                                               |
| `canvas`              | A reply's `document` part as a DocumentCard; the document beside the conversation (SplitPane on expanded, Sheet otherwise) to edit, autosave, step through versions, copy, download and open in Documents; sends carry `documentId` | `src/features/chat/canvas/`, its two hook points ([Chat canvas](#chat-canvas)), `documentId` in `SendOptions`; `src/api/worker/mock/canvas.ts`, `CANVAS_REPLY`; the `document` part, `documentId` |
| `temporary`           | A "Temporary chat" toggle (IconButton `pressed`) in the new-chat header: the first send creates the conversation with `temporary: true` (never listed, never used for memory); a Banner says so, there and in the conversation      | `src/features/chat/agent/use-new-chat-agent.tsx` (`useTemporaryToggle`), `TemporaryBanner` in `agent/use-conversation-agent.tsx`, `chat.agent.temporary` copy; `temporary` in the contract        |
| `assistantPicker`     | A custom-assistant picker (ModelPicker `header`, `listAssistants`) in the new-chat header, sent as `assistantId`; the assistant's name as a Badge over its conversations                                                            | `useAssistantChoice` (`agent/use-new-chat-agent.tsx`), `useAssistantBadge` (`agent/use-conversation-agent.tsx`), `assistantsQueryOptions`; `assistantId` in the contract                          |
| `promptInsert`        | "/" in any chat composer lists the commands it offers and the saved prompts (one list, decision D3; `listPrompts` on the first "/", filtered on the device); picking a prompt inserts its text, `/prompt <title>` too               | `src/app/chat-surface/composer/slash-menu.tsx` (its prompt rows and `promptsQueryOptions`)                                                                                                        |
| `contextTools`        | A "Tools for this chat" Popover in the composer of an assistant conversation: memory, connectors and knowledge bases on or off (ToggleGroupList; `getConversationContext` when it opens, optimistic `updateConversationContext`)    | `ToolsMenu` in `agent/ComposerAgentActions.tsx`, `contextQueryOptions`, `CONTEXT_MUTATION_KEY`; the context endpoints stay with the agents API                                                    |
| `usage`               | The ContextMeter in the composer: the conversation record's `usage` (context against the model's window, tokens, cost), refreshed with the record after each reply                                                                  | `UsageMeter` in `agent/ComposerAgentActions.tsx`; `Conversation.usage`, `Message.usage`, `ModelInfo.contextWindow` in the contract                                                                |
| `richCanvas`          | The canvas edits in the rich-text editor (RichTextEditor, a "Markdown" source view); the document stays markdown                                                                                                                    | `CanvasPanel.tsx` (one branch); `src/app/rich-text`; the editor's lazy chunk                                                                                                                      |
| `richComposer`        | Off by default: the composer writes rich text (RichTextEditor `variant="composer"` in the ComposerField's `editor` slot); sends markdown                                                                                            | `composer/RichComposerEditor.tsx` and its branches in `Composer.tsx` and `NewChatComposer.tsx`                                                                                                    |

A reply's parts are drawn in the order they came by the one chat (`src/app/message-parts`, `replyFlow`); the Chat
tab's own assistant rows (`MessageRow`, `splitParts`) retired with one chat step 17.

## Messenger mode

`CAPABILITIES.messaging` (`config/capabilities.ts`) adds direct, group and channel conversations to the same chat:
one route, one `ConversationView`, one `ChatTimeline`, one `Composer`. Its code is `src/features/chat/messenger/`;
what it changes elsewhere is listed in [remove-messenger-mode](../recipes/remove-messenger-mode.md). With `enabled`
off the chat is exactly the assistant chat (`tests/unit/features/chat/messaging-off.test.tsx`).

| Piece                                    | What it does                                                                                                                                                                                                                                        |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MessengerRuntime` (`runtime.ts`)        | Created with the chat runtime. Holds the live subscription (`acquire`, held by `ChatPage` while chat is on screen), the stores, the outbox, voice-message blob URLs, and the user's own changes (react, edit, delete, mark read)                    |
| stores (`stores.ts`)                     | `ConnectionStore` (status; `offline` after a 1.5 s grace: the Banner), `TypingStore` (6 s expiry), `ReceiptStore` (others' read/delivered markers), `PresenceStore` (live presence): keyed subscriptions, immutable snapshots                       |
| `Outbox` (`outbox.ts`)                   | Optimistic posts keyed by a UUIDv7 client id, sent one at a time per conversation in order, held while the connection is lost and resumed on reconnect (or `online`), retried with backoff (1/2/4 s), then `failed` with Retry; voice uploads first |
| reducers (`reducers.ts`)                 | Pure: reactions, tombstones, list summaries, records, receipts → delivery, the unread divider, grouping and day breaks                                                                                                                              |
| rows (`MessengerRow.tsx`, `row-view.ts`) | The kit's MessageFrame `incoming` / `outgoing`, DaySeparator, UnreadDivider, QuotedMessage, ReactionBar + EmojiPicker, ThreadSummaryChip, DeliveryStatus, AudioPlayer; actions mount once the row is engaged                                        |
| `use-conversation-messenger.tsx`         | What a messenger conversation adds to the view: members (AvatarGroup, a Sheet), the offline Banner, TypingIndicator, mentions and voice in the composer, the thread panel (SplitPane on expanded, Sheet elsewhere), marking read                    |

**How realtime reaches the timeline without breaking its guarantees.** Events land in the runtime, never in React:

- `message.created` for a loaded timeline is parsed by markdown.worker first (400 ms deadline) and then appended
  (`TimelineIndex.append`): one new slot, mounted once at its final height; arrivals of one conversation are queued so
  they land in order, and one for a timeline still loading waits for it. A timeline never opened is left to its
  history fetch. Thread replies go to the thread's query cache instead.
- `message.updated`, `message.deleted` (a tombstone) and `reaction` change one slot (`TimelineIndex.update`): that
  row re-renders, membership does not change. New text is parsed before the slot changes.
- `conversation.updated` updates the messenger list section and the record in the TanStack cache (participants keep
  their array when unchanged, so rows drawn from them do not re-render); `read`, `delivered`, `typing` and
  `presence` go to their stores, whose snapshots only the receipt, the typing line and avatars read.
- A messenger row reads its predecessor (grouping, day breaks) from an order map rebuilt per membership change,
  and is memoized on primitives and arrays that keep their identity: an arrival mounts one row and re-renders none
  (`tests/unit/features/chat/messenger.test.tsx`). Assistant conversations take none of these paths.
- After a reconnect or `realtime.resync`: the lists, records and threads are refetched, open timelines catch up
  from their newest page (`catchUp`: new messages appended, known ones updated) and the outbox resumes.

## Chat canvas

A document beside the conversation, like an artifact (`CAPABILITIES.chat.canvas`; `src/features/chat/canvas/`).

- **Contract:** a reply that writes or edits a markdown document carries a `document` part (a reference: id, action,
  title, version, summary); the document itself lives in the documents API, which is shared, not the Documents tab's.
  The canvas imports nothing from the Documents tab's folder: it reuses the library's `RichTextEditor` (with
  `chat.richCanvas`) or `DocumentEditor`, the app's `src/app/rich-text` glue and `MarkdownPreview`, and the typed client (`getDocument`, `updateDocument`, `listDocumentVersions`,
  `getDocumentVersion`); its version steps are the assistant's versions the server lists (with who wrote each),
  merged with those the loaded replies carry, so an old reply beyond the loaded pages still adds its step. "Open in
  Documents"
  shows only when the derived routes (`APP_FEATURES.routes`) include the Documents tab; `pnpm feature:remove
documents` keeps the documents API because chat calls it (the remover keeps any API that remaining code calls).
- **Hook points:** the Chat tab hands the one chat its canvas (`SessionChatHost.canvas`, `canvas/session-canvas.ts`):
  `Beside` calls `useChatCanvas` with the chat's `CanvasSource` and wraps it in `<ChatCanvas>`; `Part` draws
  `ReplyDocuments` (a `DocumentCard` per part) and `ReplyApps` in the reply's flow. Cards read the canvas through a
  context whose value never changes, so opening it re-renders no row.
- **Layout:** the conversation is always the primary pane of a `SplitPane` with `withoutSecondary="unwrap"`: with no
  canvas open (and on medium and compact, where it is a `Sheet`) the split takes no part in layout, so the
  conversation lays out as without it; on expanded the open canvas is the secondary pane (its size in
  `STORAGE_KEYS.chatCanvas`). Opening, closing and layout changes never remount the timeline. The panel
  (`CanvasPanel.tsx`) is its own lazy chunk; with the switch off the Chat tab offers no canvas (`SESSION_CANVAS` is
  null) and a build drops the rest.
- **One side panel at a time:** the canvas belongs to assistant conversations. A messenger conversation (direct,
  group, channel) has its thread and members panels and no canvas: `?canvas=` is ignored there (no request), and a
  `DocumentCard` is drawn only in assistant replies.
- **State:** the open document is the URL's `?canvas=<id>` (`CANVAS_PARAM`; an open from the app pushes an entry, so
  Close and Back pop it). A settled reply whose newest row carries a document part opens it (an edit of the open one
  shows the new version). The draft autosaves 800 ms after typing (`use-canvas-autosave.ts`: one request at a time,
  `conflict` → a Banner with Reload / Overwrite, `network` → "Offline — changes kept"); a newer server copy replaces
  a clean draft. The assistant's versions (the conversation's `document` parts) are a BranchNavigator: the newest is
  the working copy, an earlier one shows read-only with Restore.
- **Apps** (`apps.inChat`): the same host shows an app instead of a document (`?canvasApp=<id>`,
  `CANVAS_APP_PARAM`; opening one closes the other). `ReplyApps` draws an `AppCard` per `app` part; `AppPanel.tsx`
  (its own lazy chunk, absent with the switch off) is a `SidePanel` over `HostedApp`. A settled reply with an app part
  opens the app (announced as `chat.apps.announce.opened`). The Chat tab offers the host when either switch is on.
- **Focus and announcements:** a card's Open focuses the title field; Close returns focus to that Open, else the
  composer; an automatic open leaves focus where it is (expanded) and is announced (`chat.canvas.announce.opened`), as
  are a new version, a restore, Copy and Download.
- **Remove for good:** delete `src/features/chat/canvas/`, its use in `sessions/SessionThread.tsx`,
  `src/api/worker/mock/canvas.ts`
  and its lines in `mock-backend.ts`, `CANVAS_REPLY` and its streams in `src/mocks/chat.mock.ts`, `chat.canvas` copy,
  `CANVAS_PARAM`, `STORAGE_KEYS.chatCanvas`, `DocumentCard` (`pnpm component:remove DocumentCard`), the tests
  (`tests/unit/features/chat/canvas-state.test.ts`, `one-chat-canvas.test.tsx`, `tests/e2e/chat/canvas.spec.ts`, the
  canvas cases of `mock-api.test.ts`), then the `document` part and `documentId` from the contract
  (`pnpm contract:openapi`) and this switch.

## Dev hooks

Dev surfaces only (vite dev, `--mode e2e`, the Vitest projects; compiled out of production builds):

- `window.__app.preloadMessages(conversationId, count)`, registered by the chat runtime: seeds the mock backend
  with `count` generated messages, forgets what the client had of that conversation, then loads history pages
  (parsed and inserted) until `count` rows exist. The perf specs use it for 50, 1,000 and 10,000 rows.
- `window.__app.markdownStats()`: parse requests and conversions per key on the main thread, plus the worker's
  counters ("scrolling back re-parses nothing").
- `window.__app.renderCounts()` / `resetRenderCounts()`: commits per `useRenderProbe` id: `chat.page`,
  `chat.timeline`, `chat.row:<rowKey>`, `chat.composer`, `chat.sidebar` (and `shell`, `shell.nav`). Each probe sits
  inside its component's memo boundary, so it counts that component's own commits.
- `window.__app.requestLog()`: api.worker's request log, for laziness and paging assertions.
- `window.__app.simulateConnection(online)`: takes the mock connection down or back up (messenger mode's offline
  banner and outbox).
- `?mock=` scenarios per endpoint (e.g. `?mock=sendMessage:errorMidStream`, `?mock=listMessages:error@page3`) and
  the fixtures (`/chat/conv-huge` with 10,000 messages, `conv-formatting`, `conv-empty`, …):
  [api-contract.md](../api-contract.md#mock-variants-and-the-mock-grammar).

## Performance and contract tests

| Test                                                                    | Runs in                                                                                                                             | Asserts                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/unit/chat/{timeline-index,history}.test.ts`, `composer.test.tsx` | Vitest `unit`                                                                                                                       | membership rules (a page prepended onto 10,000 rows within a frame); last-screenful sizing; prepend keeps object identity; parse before insert; one page in flight; Enter, IME, touch, drafts                                                |
| `tests/e2e/chat/perf.spec.ts`, Tier A                                   | the regular Playwright projects except the variants (`@skip-variants`)                                                              | per scroll step, rendered articles and elements do not depend on N (50 / 1,000 / 10,000); articles stay within the overscan bound at three viewport sizes; scrolling back re-parses nothing                                                  |
| `tests/e2e/chat/perf.spec.ts`, Tier B (`@perf`)                         | the `perf` project only (`PW_PERF=1`: Chromium, 4× CPU throttling over CDP calibrated to the machine's load, one worker, one retry) | p95 frame time at 10,000 within 1.1× of 50, no long animation frame over 50 ms; a streaming reply's script time p95 ≤ 4 ms per frame; no long animation frame when a 320-line code fence closes (mid-reply and at the end)                   |
| `tests/e2e/chat/{paging,streams,keyboard,states}.spec.ts`               | the regular Playwright projects                                                                                                     | only the open conversation and the pages its view needs are fetched; the keyboard path to message 1 of 10,000; every failure variant; one announcement per reply; focus never on `<body>`; the focus table; axe and `data-ui` in every state |

Running them (give each concurrent run its own `E2E_LANE`; see the README):

```sh
E2E_LANE=mine pnpm exec vitest run --project unit tests/unit/chat
E2E_LANE=mine pnpm exec vitest run --project browser tests/browser/chat    # Chromium on the host
E2E_LANE=mine pnpm exec playwright test --project=chromium tests/e2e/chat  # Tier A and the rest, not Tier B
E2E_LANE=mine pnpm test:perf                                               # Tier B alone (lane mine-perf)
E2E_LANE=mine-c docker/playwright/run.sh vitest tests/browser/chat         # Firefox and WebKit
E2E_LANE=mine-c docker/playwright/run.sh perf                              # Tier B in the container
```

Tier B's budgets hold only on an otherwise idle machine: it runs alone, after the other e2e (`pnpm check:host` ends
with it), never in the regular projects. A budget known to miss is marked in its spec with `test.fail` and the
reason, so the gate stays green while the finding is open and turns red once it is fixed; then the marker goes.
