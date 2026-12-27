# Chat

The chat feature: its views and layouts, state, streams, timeline, follow rules, history paging, focus and announcements. Continued in [the composer, capabilities and modes](chat-composer-and-modes.md). Overview: [Architecture](README.md).

## Chat feature

`src/features/chat/` serves the route `chat/:conversationId?` (`route.tsx` → `ChatPage`). Since one chat step 17 it
has two kinds of chat:

- **Assistant chats are sessions** (`sessions/`): the person's projectless chats, drawn by the one chat's surface that
  the Code tab offers (`FeatureManifest.sessionChat`, `src/app/session-chat`; its transcript, composer, steers,
  versions, canvas and Share). New chat starts one (`startProjectlessChat`). An old conversation's link
  (`/chat/<conversation>`) opens its session once `server/scripts/chat-import.ts --apply` brought it in; one not
  brought in yet says it has not moved (`sessions/ChatNotMoved.tsx`; the engine keeps its rows until the import ran
  live). A build without the Code tab has no assistant chat (decision D4): the tab is messages only.
- **Messenger conversations** (direct, group, channel; `messaging.enabled`) stay on the chat store and are drawn
  here: `ConversationView` and its timeline below.

The timeline's contract, each part tested ([performance and contract tests](chat-composer-and-modes.md#performance-and-contract-tests)):

- **Virtualized thread**: only the rows in and just around the viewport are in the DOM, whatever the length.
- **Parse once, off the UI thread**: markdown is parsed in markdown.worker and cached; scrolling, remounts, theme
  and zoom never re-parse ([rendering finished messages](threads-and-data.md#rendering-finished-messages)).
- **Lazy, paged history**: only the open conversation is fetched, newest screenful first, older pages on demand.
- **Library and brand only**: every control is a UI-library component (`Button`, `IconButton`, `ComposerAction`,
  all on `Pressable`; the `ComposerField` pill around the message text); sizes come from the brand (`minRowEstimatePx`, `composerMaxHeight`, `historyLoaderHeight`,
  `contentMaxWidth`, `touchTarget`), text from the `chat.*` catalog.
- **Accessible**: an APG feed, focus that never falls to `<body>`, and one announcement per outcome.

| Path                                         | Contents                                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `ChatPage.tsx`                               | the route component: picks the view for the layout, registers the sidebar and the chat shortcuts              |
| `ConversationView.tsx`, `NewChatView.tsx`    | an open messenger conversation (header, thread states, timeline, composer); `/chat`: New chat                 |
| `sessions/`                                  | chats on sessions: the list's merge, `SessionThread` (the one chat's surface), `ChatNotMoved`, `MessagesHome` |
| `state/`                                     | the chat runtime and its stores, TanStack query definitions (`queries.ts`, `paging.ts`), hooks (`hooks.ts`)   |
| `timeline/`                                  | `ChatTimeline` (the transcript engine), `JumpToLatest`, the render gate, a message's files, the font wait     |
| `composer/`, `sidebar/`                      | `Composer`; `ConversationSidebar` and `ConversationList`                                                      |
| `markdown/`                                  | the main-thread half of the markdown pipeline: `MarkdownClient`, RenderStore/RenderCache, hast → React        |
| `shortcuts.ts`, `navigation.ts`, `format.ts` | chat shortcuts; location state (`focus`, `compose`); Intl timestamps in the catalog locale                    |

### Views and layouts

- **Expanded / medium**: the conversation list is the shell's sidebar (`ShellSidebar`: the column, or the drawer on
  medium) under a "New chat" button; `<main>` shows the open chat, or `NewChatView` on `/chat` (without the Code tab:
  `MessagesHome`, with New message, and no New chat). List rows
  are one-line titles grouped by recency (Today, This week, Earlier: labels drawn for sighted users, with each row's
  date in visually hidden text); the open conversation's title is semibold.
- **Compact**: one pane. `/chat` is the conversation list (New chat in the header), `/chat/:id` the thread with a
  back control; New chat shows `NewChatView` on `/chat` through location state (`compose: true`).
- `SessionThread` decides what `/chat/<id>` is: a projectless session (the one chat's surface), an imported
  conversation (redirect to its session, keeping `?message=`), a project's session (its project), or the chat store's
  view (a messenger conversation, an old chat not moved yet, not found).
- `ConversationView` renders the header (the conversation title is the page `h1`), the thread through `StateView`
  (loading, not found or error with Retry, empty, populated) and the composer. The timeline mounts only once the
  newest screenful is parsed (`TimelineState.ready`), the conversation record is loaded and the brand fonts are
  ready (`useBrandFontsReady`, at most 1.5 s), so Virtuoso's first measurement is final; sending waits for the same.
- `NewChatView`'s first send starts a projectless chat with the choices made (temporary, assistant, model, memory,
  knowledge, harness) and replace-navigates to it with the message in the location state (`opening`), which the
  surface sends once it has the chat open; Back never returns to an empty draft page.
- Where the browser does not shrink the layout viewport for the on-screen keyboard (iOS Safari), `ChatPage` pads
  the page by the part of `visualViewport` the keyboard covers, so the composer stays above it.

### Chat state

Everything chat keeps outside React lives in the **chat runtime** (`state/runtime.ts`), created once per
`AppServices` (a module-level `WeakMap`) so it outlives route changes: coming back to a conversation finds its
timeline as it was. (A chat on sessions keeps its state in the one chat's `AgentController`, not here.) React reads it through
`useSyncExternalStore` hooks (`state/hooks.ts`), each subscribed to one slice.

| Store                                                              | Owns                                                                                                                                  | Notifies → who listens                                                                                                               |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `TimelineIndex` (one per conversation)                             | row membership and order, as its **only** owner. A row is a slot keyed by `clientMessageId ?? id` of the message that first filled it | membership (`ids`, prepended count, set size) → the timeline; per row key → that article                                             |
| `ConversationTimeline` (one per conversation)                      | turning history pages into rows (parse before insert) and the top edge's state (`idle` · `loading` · `error` · `end`)                 | `ready` and edge changes → `ConversationView`, the timeline; `onPrepend(added)` → the timeline (announce, re-anchor, keep buffering) |
| RenderStore + RenderCache (`markdown/`)                            | rendered markdown per render key                                                                                                      | per key → that `MessengerRow`, its only subscription                                                                                 |
| `RowUiStore`                                                       | per-row UI state that must survive virtualization: a code block's "Show more" steps, a loaded image                                   | nothing: read when a block mounts (`MarkdownUiStateContext`)                                                                         |
| Follow store (one per open conversation)                           | the sticky flag ([follow rules](#follow-sticky-rules))                                                                                | flips → `JumpToLatest` only; the timeline reads it imperatively                                                                      |
| Chat UI store (Zustand, vanilla)                                   | composer drafts per conversation; the message being edited; the chosen model                                                          | per selector → the composer (its draft)                                                                                              |
| TanStack Query (`chatKeys`: conversations, conversation, messages) | the conversation list, conversation records, message history ([paging](#history-paging))                                              | the sidebar, `ConversationView`, `useHistory`                                                                                        |

Row keys never change for a slot's lifetime, so React never remounts a row because its message changed: the server
echo of an optimistic post carries the same `clientMessageId`, and a page of older history changes membership only
(no message row commits). When a conversation's history query is garbage-collected (QueryCache `removed`, after
TanStack's `gcTime` without an observer), its timeline, rows, render-cache entries and row UI state are dropped with
it.

The old assistant path (the StreamManager and its MessageStore, sends queued while a reply ran, Edit, Regenerate and
Retry on chat-store replies) retired with one chat step 17: a message sent while a reply runs is a steer on the
session (decision D2), and a reply's drawing is `src/app/message-parts` in the one chat.

### Timeline

`timeline/ChatTimeline.tsx` draws messenger conversations on the chat kit's transcript engine (`TranscriptFeed`).

- **Virtuoso**: `data` is `TimelineIndex.ids` (keys only; a new array on membership changes only, never per token),
  `computeItemKey` the key, `firstItemIndex` 1,000,000 minus the rows prepended (a prepend keeps the anchor),
  `initialTopMostItemIndex` the last row aligned to the end, `alignToBottom` for short threads, `increaseViewportBy`
  800 px above and 400 px below, `followOutput` off ([follow rules](#follow-sticky-rules)).
- **Parts** (module scope: Virtuoso remounts a part whose type changes): the **Scroller** is the library's
  `ScrollAreaViewport` (not a tab stop; `overscroll="none"`, because WebKit drops `scrollTop` writes during a
  rubber-band bounce); the **List** is the APG feed (`role="feed"`, named after the conversation, `aria-busy` while
  a page loads, `tabIndex=-1`); each **Item** is one `<article tabIndex=-1>` with
  `aria-labelledby` (author), `aria-describedby` (time), `aria-posinset` (the message's `position`), `aria-setsize`
  (the server's count, or the highest position known; -1 when unknown); the
  **Header** is the history edge ([paging](#history-paging)).
- **`MessengerRow`** (`messenger/MessengerRow.tsx`) is memoized with primitive props (plus the message's `parts`
  and reactions) and has one subscription: its render key in the RenderStore, read through the render gate. It
  draws a bubble through the library's `MessageFrame`; its actions are the library's `MessageActions` (react,
  reply, thread, edit and delete one's own, Copy link, Report and Block). The `showTimestamps` and `compactMessages`
  settings (read in `ChatPage`) set each row's time visibility and density. Rendered markdown shifts headings down two
  levels (the page owns `h1`) and loads remote images only on request (`RemoteImage`, through the backend media
  proxy).
- **Render ahead**: on every range change, rows up to 30 beyond the rendered range (both directions) without a
  cached render are sent to `renderMessages`; a row that still mounts without one asks for itself.
- **Render gate** (`render-gate.ts`): while the user scrolls up and the view is not following, a row whose render
  changes keeps the render it showed, released 60 ms after scrolling stops (110 ms after the last user scroll event)
  or at once when following resumes, so the engine never compensates against the gesture.
- **Re-anchoring**: the first visible row and its offset are captured while scrolling; after a width change or a
  prepend, a drift that Virtuoso has not compensated within a frame is corrected, until the anchor has held for 3
  frames (30 at most) or the user scrolls.

### Follow (sticky) rules

One mechanism: the follow store's sticky flag, "keep the newest content in view".

- **Cleared only by user gestures that move the view up**: wheel up, an upward touch drag, PageUp / ArrowUp / Home /
  Shift+Space in the scroller (not in an editable field), a pointerdown on the scrollbar gutter, an upward scroll
  under a held pointer or within 300 ms of a pointerdown, "Load earlier messages", and focus moving to older content
  (a control or message other than the newest). Never by a programmatic scroll, a re-measure or a prepend.
- **Set by** sending, "Jump to latest", or the user moving the view down to within 24 px of the bottom: a scroll
  that follows wheel, touch, key or pointer input that asked to go down. Neither Virtuoso's (debounced) at-bottom
  signal nor a prepend's compensation counts.
- **While sticky**, every height change pins once (`scrollTop = scrollHeight`): seen by a ResizeObserver on the
  scroller and the feed in the frame of the change, and by Virtuoso's `totalListHeightChanged` a frame later. Not
  under a held pointer (a scrollbar drag or a selection; pinned on release) and not on a hidden page (pinned when it
  becomes visible).
- Virtuoso's `followOutput` stays off: it follows with `scrollToIndex`, which retries while the list keeps changing
  (a whole streaming reply) and would override a user scrolling up. An appended row grows the feed, which the same
  pin handles.
- **"Jump to latest"** shows only while not sticky (it is the flag's only subscriber); it sets the flag, pins
  directly and focuses the newest message.

### History paging

- **Laziness**: only the open conversation's history is fetched (`useHistory`: one infinite query per
  conversation). The first page is the **last screenful**,
  `clamp(ceil(viewport height / minRowEstimatePx) + 10, 10, 100)` of the newest messages, plus one more page before
  first paint when it cannot fill the viewport. Older pages are fetched at the server's maximum (100).
- **Parse before insert**: a page's messages are rendered (2 s deadline; late ones become plain text and are
  upgraded off-screen) before their rows reach the index, so a row never mounts `pending` or changes height on
  arrival.
- **One trigger**: on `rangeChanged`, and again after each prepend until two viewports are buffered, older history
  loads when fewer than 20 rows or less than two viewports of content are above the view. `fetchOlder` hands back
  the operation in flight and passes `cancelRefetch: false`, so a second trigger never discards a page being parsed.
- **The edge**: Virtuoso's header above the feed has one height in every state (`PageEdge`: loading, error with
  Retry, "Beginning of conversation"), so its changes never move the rows. Next to it, a real "Load earlier
  messages" button is the keyboard and assistive-technology path, outside the feed. A failed page waits for Retry:
  no automatic retry, no loop.
- **Query options** (`messagesQueryOptions`): both page params are real cursors (`before` older, `after` newer), so
  a refetch replays the same window; `structuralSharing: false` keeps every loaded page and message object across a
  prepend (TanStack's default deep-compares the whole cache, O(all loaded messages) per page); `staleTime: Infinity`,
  no refetch on focus, reconnect or mount, no `maxPages`, no retry.
- **Conversation list**: newest first, 30 per page, in a virtualized listbox (`VirtualList`, the open conversation
  `aria-current="page"`) that loads the next page at its end, with the same `PageEdge` and a "Load more
  conversations" button.

### Focus and announcements

| When                                                | Focus goes to                                                                 |
| --------------------------------------------------- | ----------------------------------------------------------------------------- |
| choosing a conversation, expanded / medium          | stays in the list (the thread updates beside it)                              |
| choosing a conversation, compact                    | the thread's heading                                                          |
| New chat (button or shortcut)                       | the composer                                                                  |
| the first send from New chat                        | the new chat's composer (replace navigation)                                  |
| "Jump to latest"                                    | the newest message                                                            |
| a focused message is virtualized away               | the feed; back on the message when it remounts, or at the next navigation key |
| "Load earlier messages" disappears (the beginning)  | the first message                                                             |
| Retry of a failed page                              | "Load earlier messages" (busy), which takes its place                         |
| "Load image" is replaced by the image while focused | the image                                                                     |

Feed keys (APG feed): PageUp / PageDown move to the previous / next message, mounting it first when it is
virtualized away; Ctrl+End goes to the composer; Ctrl+Home to "Load earlier messages", or to the page heading when
there is none.

Announcements go through the UI library's live regions (`useAnnounce`). A chat on sessions announces its replies
through the one chat's surface (src/app/chat-surface).

| Event                                     | Copy key                                          | Politeness |
| ----------------------------------------- | ------------------------------------------------- | ---------- |
| older messages inserted                   | `chat.timeline.loadedOlder.one` / `.other`        | polite     |
| a conversation chosen (expanded / medium) | `chat.sidebar.opened`                             | polite     |
| Copy                                      | `chat.message.copied` / `chat.message.copyFailed` | polite     |
| a new chat could not be started           | `chat.newChat.failed` (and a toast)               | assertive  |
