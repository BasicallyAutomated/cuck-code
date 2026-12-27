/**
 * Optional capabilities — THE switchboard for behaviour that is not a whole tab (tabs live in config/features.ts).
 * This app is a template: teams keep some pieces and strip others. Every optional behaviour registers here, and
 * the app must work (and every gate stay green) with any switch turned off.
 *
 *  - Turn something off: set its switch to false. Its UI disappears, its requests are never made, and nothing
 *    else changes. The code stays in place.
 *  - Remove it for good: follow the recipe its owner links in the JSDoc below (docs/recipes/).
 *  - A group that belongs to one tab is keyed by the feature id (camelCase) or tagged `@feature <id>` in its JSDoc:
 *    `pnpm feature:remove <id>` deletes it with the tab.
 *  - Add a capability: add a key above the anchor, read it as `CAPABILITIES.<group>.<switch>` (builds fold that
 *    expression to its literal, tools/vite-plugin-capabilities, so a switched-off branch is dead code the bundler
 *    drops), and add an off-state test.
 *
 * Dependency-free on purpose: the app, Node tooling and the e2e suite all import it.
 */
export const CAPABILITIES = {
  /**
   * LLM chat power features (src/features/chat). Off: the switch's UI is gone, its endpoints are never called and
   * the chat stays a plain send / stream / regenerate conversation (tests/unit/features/chat/capabilities-off.test.tsx).
   * Typed `boolean` (`as boolean`) so code can test them. Remove one for good:
   * docs/architecture/chat-composer-and-modes.md › Chat capabilities lists each switch's files and endpoints.
   */
  chat: {
    /** Files on messages: Attach and the drop area in the composer, upload progress, files in messages, a viewer. */
    attachments: true as boolean,
    /** Edit a sent message and send it again (the edit starts a new branch of the conversation). */
    editing: true as boolean,
    /**
     * "‹ 2 / 3 ›" on messages with versions (edits, regenerations) in a chat on sessions (the one chat); switching
     * swaps the thread that follows. Off: no navigator, no version request; the server keeps the versions anyway (D1).
     */
    branching: true as boolean,
    /** The model's reasoning (`thinking` parts) in a collapsed block above the reply. */
    thinking: true as boolean,
    /** The tools a reply used (`tool_call` / `tool_result` parts), one card each. */
    toolCalls: true as boolean,
    /** Numbered source markers in a reply's text and the list of sources under it (`citation` parts). */
    citations: true as boolean,
    /** Thumbs up / down on replies, saved on the server. */
    feedback: true as boolean,
    /** Choose the model in the composer (GET /v1/models); the choice goes with each request. */
    modelPicker: true as boolean,
    /** Rename, pin and delete conversations (list context menu, header More menu); pinned ones listed first. */
    conversationActions: true as boolean,
    /** A search field above the conversation list (server-side `q` on the list endpoint). */
    search: true as boolean,
    /** TeX math (`$…$`, `$$…$$`) typeset by KaTeX as MathML in the markdown worker. */
    math: true as boolean,
    /**
     * Mermaid fences (```mermaid) shown as a code block labelled "Diagram". Drawing them is not built: Mermaid
     * renders through the DOM and injects styles the CSP forbids (docs/backlog.md › Diagrams). Default off.
     */
    diagrams: false as boolean,
    /**
     * The canvas: a reply that writes or edits a markdown document (a `document` part) shows a DocumentCard, and the
     * document opens beside the conversation (a resizable SplitPane on expanded layouts, a Sheet on medium and
     * compact; `?canvas=<id>` in the URL) to edit, autosave, step through the assistant's versions, copy, download
     * and, when the Documents tab ships, open in Documents. Sends carry the document in context (`documentId`).
     * It saves through the documents API, which `feature:remove documents` keeps while chat calls it. Off: `document`
     * parts are ignored, no canvas, no documents request. Remove for good:
     * docs/architecture/chat-composer-and-modes.md › Chat canvas.
     */
    canvas: true as boolean,
    /**
     * Temporary (incognito) chats: a "Temporary chat" toggle on the new-chat page creates the conversation with
     * `temporary: true` (never listed in the history, never used for memory); the conversation shows a banner saying
     * so. Off: no toggle, no banner, `temporary` is never sent. Remove for good: docs/recipes/remove-agent-tools.md.
     */
    temporary: true as boolean,
    /**
     * Custom assistants in the chat: an assistant picker on the new-chat page (`listAssistants`; the choice goes as
     * `CreateConversationRequest.assistantId`) and the assistant's name over a conversation started with one.
     * Managing assistants is the Agents tab's (`agents.assistants`). On the engine (server/features/assistants) a chat's
     * assistant opens each of its turns with its instructions. Off: no picker, no request.
     */
    assistantPicker: true as boolean,
    /**
     * The prompt library in the composer: "/" at the start of a word lists saved prompts (`listPrompts`, PromptSuggest)
     * and picking one inserts its text. Managing prompts is the Agents tab's (`agents.prompts`). Off: "/" is plain text.
     */
    promptInsert: false as boolean,
    /**
     * The composer's tools menu: per conversation, the agent's approval mode and its tools (a reply is a turn of the
     * chat's agent, the same as a Code session's: `ConversationContext.agent`), and memory, each connector and each
     * knowledge base on or off (`getConversationContext` / `updateConversationContext`; replies then cite the knowledge
     * bases' documents as `citation` parts). Off: no menu, no context request; the server's defaults apply (Ask first).
     */
    contextTools: true as boolean,
    /**
     * The context meter in the composer: how much of the model's context window the conversation fills, its tokens
     * and cost so far (`Conversation.usage`, ContextMeter). Off: no meter (the fields may still arrive).
     */
    usage: true as boolean,
    /**
     * The canvas edits its document in the rich-text editor (RichTextEditor, WYSIWYG, with a Markdown source view),
     * like the Documents tab; the document is still stored as markdown. Off: the canvas keeps the markdown source
     * editor with its preview (DocumentEditor). Needs `canvas`. Remove for good: the `richCanvas` branch in
     * src/features/chat/canvas/CanvasPanel.tsx (keep the side you want), then this switch.
     */
    richCanvas: true as boolean,
    /**
     * The composer writes rich text (RichTextEditor in its composer variant, markdown out: what is sent is the same
     * markdown as before). Enter sends, Shift+Enter breaks the line; "@" mentions work as in the plain field. Default
     * off: the plain ComposerField. Remove for good: src/features/chat/composer/RichComposerEditor.tsx and the
     * `richComposer` branches in Composer.tsx and NewChatComposer.tsx, then this switch.
     */
    richComposer: false as boolean,
    /**
     * Research-shaped runs: a reply's `research_progress` part draws a SourcesProgressCard (the sources the run reads,
     * live, with Stop), and an `approval_request` with a `plan` preview draws a PlanApprovalCard (approve, edit or
     * reject the plan before the run starts; src/app/approvals/ApprovalRequestView.tsx, the Approvals tab). Plug in a
     * harness: docs/recipes/plug-in-your-research-harness.md. Off: a plan request draws the generic approval card. (The
     * Chat tab's own reply rows that drew both retired with one chat step 17.) Remove for good: delete
     * packages/ui/src/Research (`pnpm component:remove` each) and its uses, then this switch.
     */
    researchRuns: true as boolean,
  },
  /**
   * The ⌘K command palette (src/app/shell/command-palette): Mod+K or the Search control in the rail / compact
   * header opens it; it lists "Go to" commands (feature manifests), shell actions and what features' search
   * sources find. Also the keyboard-shortcuts help dialog ("?"), which lists the shortcut registry.
   * Remove for good: delete src/app/shell/command-palette/, its two mounts (AppShell, PrimaryNav/ShellHeader
   * `SearchControl`), `search` in src/app/features/manifest.ts and the `shell.palette.*` copy, then this group.
   */
  commandPalette: {
    enabled: true as boolean,
  },
  /**
   * The notification center (src/app/shell/notifications).
   *  - `center`: a bell with an unread count in the rail's foot and the compact header; it opens the list
   *    (`GET /v1/notifications`) with mark one / all read, updated live by `notification.created`.
   *  - `osNotifications`: system notifications for new ones while the app is in the background, through the
   *    platform adapter (`Platform.notifications`); permission is asked from a settings toggle, never on load.
   *    Needs `center` (it follows the center's live updates).
   * Remove for good: delete src/app/shell/notifications/, its mounts (PrimaryNav, ShellHeader, AppShell) and its
   * settings section (src/app/shell/settings-sections.ts), `notifications` in src/platform, the
   * `shell.notifications.*` copy, tests/unit/shell/notifications/ and tests/e2e/shell/notifications.spec.ts, then
   * this group. The notifications API (src/api/contract/notifications.ts) can go with it.
   */
  notifications: {
    center: true as boolean,
    osNotifications: true as boolean,
  },
  /**
   * Files (the Files tab, `src/features/files`).
   *  - `upload`: the Upload button, the drop zone over the page and per-file progress (`api.upload`, then
   *    `createFile` into the open folder). Off: the tab is read-only (rename and delete stay).
   *    Remove for good: delete `src/features/files/upload.ts` and `UploadTray.tsx` and the `upload` branches in
   *    `FilesPage.tsx`, then the `createFile` endpoint (contract, HTTP schema, mock handler and variants).
   *    No off-state test: the Files tab is not in this build, so only its kept readers depend on it.
   *  - `folders`: folders, the breadcrumb trail and "New folder". Off: one flat list of every file (`flat: true`).
   *    Remove for good: delete `src/features/files/FolderBar.tsx` and the `folders` branches in `FilesPage.tsx`,
   *    then `createFolder`, `ListFilesQuery.folderId` and `FileDetails.ancestors` from the contract.
   *    No off-state test: the Files tab is not in this build, so only its kept readers depend on it.
   * (`as boolean`: a switch is a setting, not a literal type, or lint calls every check of it always true.)
   */
  files: { upload: true as boolean, folders: true as boolean },
  /**
   * Documents (src/features/documents): how the editor saves and what it shows.
   *  - `autosave`: edits save on their own a moment after typing stops, with a status line ("Saving…", "Saved",
   *    "Offline — changes kept", "Couldn’t save · Retry"). Off: an explicit Save button (and Mod+S) instead.
   *    No off-state test: the Documents tab is not in this build, so only its kept readers depend on it.
   *  - `preview`: the editor's Preview and Split modes, rendered by the app's markdown worker. Off: the markdown
   *    source only (the markdown pipeline is never asked to render a document). Applies to the markdown editor, so
   *    only while `richText` is off (the rich editor is its own preview).
   *    No off-state test: the Documents tab is not in this build, so only its kept readers depend on it.
   *  - `richText`: documents open in the rich-text editor (RichTextEditor: WYSIWYG, with a "Markdown" source view);
   *    they are still stored as markdown, and autosave is the same. Off: the markdown source editor (DocumentEditor)
   *    and its preview, as before. The rich editor's code is a lazy chunk either way, loaded only when one opens.
   *    No off-state test: the Documents tab is not in this build, so only its kept readers depend on it.
   *  - `spreadsheets`: a second document kind, the spreadsheet ("New spreadsheet" on the list; the sheet editor with
   *    formulas, formatting, sheets, sort and filter, charts, clipboard and .xlsx/.csv files). Off: markdown
   *    documents only; no sheet is created, listed by the mock or opened (the sheet page's chunk, the engine and
   *    the xlsx worker never load). Remove for good: docs/recipes/spreadsheets.md › Remove spreadsheets.
   *    No off-state test: the Documents tab is not in this build, so only its kept readers depend on it.
   *  - `sheetAssist` (needs `spreadsheets`): the assistant's helpers in the sheet editor — explain this formula, fill
   *    this column, chart this range (`assistSheet`, POST /v1/documents/:documentId/assist). Off: no Assistant menu,
   *    the endpoint is never called. Remove for good: delete src/features/documents/sheets/use-sheet-assist.ts and
   *    its Assistant menu in SheetDocumentPage.tsx, then `assistSheet` (contract, schema, mock, docs) and this switch.
   *    No off-state test: the Documents tab is not in this build, so only its kept readers depend on it.
   * Remove for good (autosave, preview): delete the branch the switch guards in src/features/documents/DocumentPage.tsx
   * (the code that runs when it is true for a removal, false for a keep), then this group. Removing the whole tab
   * (`pnpm feature:remove documents`) removes this group with it.
   */
  documents: {
    // `as boolean`: a switch is a setting, not a literal (a branch on a literal `true` reads as dead code to lint).
    autosave: true as boolean,
    preview: true as boolean,
    richText: true as boolean,
    spreadsheets: true as boolean,
    sheetAssist: true as boolean,
    /**
     * Citations in the rich-text editor: numbered, footnote-style citation nodes (a source's title and link, from a
     * research run, a copied chat reply with sources, or "Cite a source"), stored as markdown footnotes (`[^1]` and
     * `[^1]: [Title](url)`), and a numbered "Sources" section added when the document is exported. Off: the editor has
     * no citation command, existing citations stay as the footnote markdown they are (kept exactly, never lost), a
     * copied reply keeps its plain "[1]" markers and export adds no sources section.
     * No off-state test: the Documents tab that held its tests is not in this build; the chat and export read it.
     */
    citations: true as boolean,
  },
  /**
   * Messenger mode (src/features/chat/messenger): direct, group and channel conversations beside the assistant
   * ones, in the same engine (one timeline, one composer), like a team chat with an AI bot in it.
   *  - `enabled`: the switch for all of it. Off: the chat is exactly the assistant chat — the list asks for
   *    assistant conversations only (`kind: 'assistant'`), no realtime subscription, no messenger endpoint is ever
   *    called, and none of the switches below matter (tests/unit/features/chat/messaging-off.test.tsx).
   *  - `typing`: "Sam is typing…" from realtime `typing` events, and the user's own typing sent (`api.sendTyping`).
   *  - `presence`: presence on avatars (list rows, the header, the participants panel), live from `presence`.
   *  - `reactions`: emoji reactions under messages (ReactionBar + EmojiPicker, `setReaction`).
   *  - `threads`: replies in a thread (the thread panel: SplitPane beside the conversation on wide screens, a
   *    Sheet elsewhere; `listThreadReplies`, `postMessage` with `threadId`).
   *  - `readReceipts`: "Delivered" / "Read" (with the readers) on the user's latest message (`listReadMarkers`,
   *    `read` / `delivered` events). The user's own read marker is always kept (unread counts need it).
   *  - `mentions`: "@" suggestions of the conversation's participants in the composer (MentionSuggest).
   *  - `voiceNotes`: record a voice message (VoiceRecorder over the platform's MediaRecorder adapter; the web build's
   *    Permissions-Policy then allows the microphone for the app's own origin), play them back (AudioPlayer).
   * Remove for good: docs/recipes/remove-messenger-mode.md.
   */
  messaging: {
    enabled: true as boolean,
    typing: true as boolean,
    presence: true as boolean,
    reactions: true as boolean,
    threads: true as boolean,
    readReceipts: true as boolean,
    mentions: true as boolean,
    voiceNotes: false as boolean,
  },
  /**
   * Real-user metrics (src/app/metrics).
   *  - `webVitals`: Core Web Vitals of real sessions — LCP, INP, CLS and TTFB, from the browser's own
   *    PerformanceObserver entries (no third-party script, no beacon) — reported through the platform log hook
   *    (`Platform.log`, event `web-vital`: name, value, rating; content-free). Production builds only (web, Tauri;
   *    the e2e build too). The web adapter's log is silent in production, so out of the box nothing leaves the
   *    device: forward them to a backend by replacing the sink (docs/architecture/performance.md › Real-user metrics).
   *    Off: no observer, no chunk, no log line.
   * Remove for good: delete src/app/metrics/, its start in src/app/startup.ts and tests/unit/shell/web-vitals.test.ts,
   * then this group.
   */
  metrics: {
    webVitals: true as boolean,
  },
  /**
   * Offline (web builds only; the Tauri app has its files on disk).
   *  - `shellCache`: a service worker part (`/sw.js`, src/platform/service-worker/) precaches the app shell (what
   *    index.html loads, the workers and the default tab) and serves `index.html` network-first, hashed `/assets/`
   *    cache-first; it never touches API calls. The app then opens offline, and a new deploy shows a "A new version
   *    is ready · Reload" toast. Default off: a service worker outlives the deploy that installed it, so turn it on
   *    deliberately (docs/recipes/enable-the-offline-shell.md). Off: no `sw.js` in the build, and an app that once
   *    had it on unregisters it and deletes its caches on the next load. In dev/e2e builds `?shellCache` turns it on
   *    for that page load (tests).
   * Remove for good: docs/recipes/enable-the-offline-shell.md › Remove it.
   */
  offline: {
    shellCache: false as boolean,
  },
  /**
   * Voice, video and media (docs/recipes/connect-media-backends.md: the contracts, the mock and each backend's
   * checklist). One switch per piece; off means no button, no request, no realtime action and no permission asked.
   *  - `voiceMode`: talk with the assistant (src/features/chat/voice): a full-screen voice view opened from the
   *    composer, push-to-talk or hands-free (voice activity detection), the transcript as it streams, the spoken
   *    reply with pause, speed and voice, and interrupting it by talking (barge-in). Audio goes up and down over the
   *    realtime connection (`voice.*` actions and events); the turns are saved in the conversation. Needs the
   *    platform's voice stream (`Platform.voiceStream`); without it the button is not offered.
   *  - `sessionVoice`: say a turn instead of typing it, in the Code tab's sessions (desk and phone) and projectless
   *    chats (src/app/chat-surface/voice): the microphone beside Send records one turn, the engine hears it with the
   *    person's speech-to-text account (`transcribeSpeech`, server/features/voice) and the words are sent as an
   *    ordinary message; the voice bar above the composer can read each reply aloud on the device (speech synthesis;
   *    off until the person turns it on). Needs the platform's recorder (`Platform.voiceRecorder`); without it the
   *    microphone is not offered.
   *  - `calls`: audio and video calls in messenger conversations (src/features/chat/calls; needs
   *    `messaging.enabled`): ringing with Accept / Decline, the in-call grid with mute, camera and a speaking
   *    indicator, a minimised call that floats over the app, and the call log in the conversation (`call` parts).
   *    WebRTC behind the signaling contract (`call.*` over realtime); the mock plays the others from local loopback
   *    streams. Needs the platform's media (`Platform.media`).
   *  - `screenShare`: share a screen in a call (needs `calls`; `getDisplayMedia`, absent on phones).
   *  - `imageGeneration`: images in assistant replies (`image_generation` parts, src/app/images): the variations
   *    grid with select, upscale and regenerate. The Images tab is a tab of its own (config/features.ts).
   *  - `imageEditing`: the image editor (inpaint with a brush mask and a prompt, outpaint, crop) in replies and in the
   *    Images tab. Off: no Edit action and no edit request.
   *  - `videoPlayback`: video and audio files in messages play in place (VideoPlayer with captions, AudioPlayer).
   *    Off: they are file cards that open outside, as before.
   * The web build's Permissions-Policy and the macOS privacy strings follow these (config/csp.ts,
   * docs/native-builds.md › macOS). Remove for good: docs/recipes/connect-media-backends.md › Remove a piece.
   */
  media: {
    voiceMode: false as boolean,
    sessionVoice: true as boolean,
    calls: false as boolean,
    screenShare: true as boolean,
    imageGeneration: true as boolean,
    imageEditing: true as boolean,
    videoPlayback: false as boolean,
  },
  /**
   * Shared conversations (contract src/api/contract/sharing.ts).
   *  - `conversations`: Share in an open chat's header (the Chat tab's chats on sessions, src/features/chat/sessions/
   *    SessionThread.tsx; ShareDialog: a view link, organisation or anyone signed in, copy, update, revoke; the engine
   *    serves it, server/features/sessions/shares.ts), gated by the `conversations.share` permission; the `shared` tab
   *    (no nav entry) shows a link at /shared/<token>. Off: no Share action and no sharing request (the shared tab
   *    still shows links made elsewhere: remove it with `pnpm feature:remove shared`).
   * Remove for good: docs/recipes/collaboration.md › Remove a piece.
   */
  sharing: {
    conversations: true as boolean,
  },
  /**
   * Billing (src/app/billing; contract src/api/contract/billing.ts): plans, usage and limits. The payment provider
   * (Stripe, Paddle, …) is the backend's: the app never sees a card, it opens the provider's hosted checkout and
   * customer portal by URL (docs/recipes/connect-billing.md).
   *  - `enabled`: the switch for all of it — the "Plan and usage" and "Billing" settings sections (current plan,
   *    usage meters, payment method), the plans dialog (`?plans`, PricingTable: upgrade, downgrade, checkout), the
   *    entitlements query and the plan gates (`useEntitlement`). Off: no billing UI, no billing request, and every
   *    gate answers "allowed" (tests/unit/billing/billing-off.test.tsx).
   *  - `invoices`: the invoice list in the Billing section (`listInvoices`). Off: no list, no request.
   *  - `limits`: the soft warning (from 80 % of a meter) and the hard stop with an Upgrade action where a meter is
   *    spent: above the chat composer (messages, tokens) and the Files upload (storage). Off: no notice, nothing
   *    blocked on the client (the server still enforces its limits: `limit_reached`).
   * Remove for good: docs/recipes/connect-billing.md › Remove billing.
   */
  billing: {
    enabled: false as boolean,
    invoices: false as boolean,
    limits: false as boolean,
  },
  /**
   * Languages (config/locales.ts, catalogs in src/copy/<lang>/). Every build ships the catalogs in LOCALES (each
   * one but English is a lazy chunk) and picks one at start-up: the user's choice, else the system's languages,
   * else English.
   *  - `languagePicker`: the Language row in Settings (LocalePicker; a choice reloads the app in that language).
   *    Off: no row; the app follows the system's languages (a team shipping one language lists only it in LOCALES).
   * Remove a language: docs/recipes/add-a-language.md › Remove a language.
   */
  i18n: {
    languagePicker: true as boolean,
  },
  /**
   * Product analytics (src/app/analytics): `track(event, props)` over the typed event catalog
   * (src/app/analytics/catalog.ts), into a sink — by default one content-free `Platform.log` line per event; no
   * vendor. Nothing is recorded until the user consents (`setAnalyticsConsent('granted')`, the hook a consent
   * banner flips).
   *  - `events`: Off: `track()` is a no-op the build drops, no page views are recorded, no consent is read.
   * The app ships this OFF and tests/node/safe-defaults.test.ts pins it (LEDGER AR.9: no telemetry).
   * Remove for good: docs/recipes/wire-an-analytics-vendor.md › Remove analytics.
   */
  analytics: {
    events: false as boolean,
  },
  /**
   * Remote feature flags (src/app/flags; the catalog and defaults in config/flags.ts). Capabilities decide what is
   * BUILT; flags decide what of it is SHOWN, per user or workspace, at run time (`useFlag(name)`).
   *  - `remote`: ask the server (`GET /v1/flags`) and remember its last answer on the device. Off: every flag is
   *    its default from config/flags.ts and no request is made (dev builds still take overrides from the Lab).
   * Remove for good: docs/recipes/add-a-feature-flag.md › Remove remote flags.
   */
  flags: {
    remote: true as boolean,
  },
  /**
   * Onboarding tours (src/app/tours; the library's Tour): coach marks that step through the UI once per user — the
   * shell's first-run tour and the tours feature manifests declare (`tours`). Skippable, keyboard-operable,
   * remembered per user on the device. Dev and e2e builds start them only with `?tours` (tests and the gallery are
   * never interrupted).
   *  - `enabled`: Off: no tour, no anchors looked up, nothing stored.
   * Remove for good: docs/recipes/add-a-tour.md › Remove tours.
   */
  tours: {
    enabled: true as boolean,
  },
  /**
   * Apps: small tools people and the assistant make inside the product (the app document,
   * src/api/contract/app-document.ts; rendered by the UI library, packages/ui/src/Apps; hosted through the apps API). The Apps
   * tab (src/features/apps: gallery, viewer, builder) is a tab in config/features.ts; these switch what is optional
   * around it, wherever apps show. The group is read outside the tab too (the chat, the CSP), so
   * `pnpm feature:remove apps` keeps it while they read it.
   *  - `code`: code apps — an app's own HTML and scripts, run in a sandboxed frame on a SEPARATE user-content origin
   *    (`APPS_ORIGIN`, config/app.config.ts; the dev server and tests use a sandboxed `srcdoc` frame), talking to the
   *    app only through the permission-checked bridge (own storage, ask the assistant, fetch through the proxy
   *    allowlist). Default OFF: turn it on only with a user-content origin deployed
   *    (docs/recipes/connect-app-hosting.md). Off: no code app is listed (`kind: 'blocks'`) or offered in the
   *    builder, one opened by link says it cannot run here, no frame, no bridge request, and the CSP keeps
   *    `frame-src 'none'`.
   *  - `inChat`: apps in the chat — a reply's `app` part shows an app card that opens the app, live, beside the
   *    conversation (the canvas pattern: a SplitPane on expanded, a Sheet elsewhere; `?canvasApp=<id>`). Off: `app`
   *    parts are ignored and the chat never requests an app.
   *  - `publishing`: share links — Share in the viewer and the builder (publish, copy the link, stop sharing) and the
   *    "Shared with me" view of the gallery. Off: apps are private to their owner; no publish request.
   *    No off-state test: the Apps tab is not in this build, so only its kept readers depend on it.
   * Remove for good: `pnpm feature:remove apps` (the tab), then the `app` branches in src/features/chat (the
   * ReplyApps cards and the canvas's app panel, docs/architecture/agents-documents-apps-plugins.md › Apps), the
   * `apps.*` reads in config/csp.ts,
   * packages/ui/src/Apps and the apps API (src/api/contract/apps.ts and its fragments), then this group.
   */
  apps: {
    code: false as boolean,
    inChat: true as boolean,
    publishing: true as boolean,
  },
  /**
   * App lifecycle: keeping the installed app current, telling users about the service, hearing about crashes.
   *  - `statusChecks`: the service status (`GET /v1/status`, anonymous) at start and every few minutes
   *    (src/app/lifecycle/status): a server-set minimum client version shows the "Update required" screen
   *    instead of the app, maintenance or degraded service a banner above the page. A failed check never blocks
   *    the app (the backend may not serve it yet). Off: no request, no screen, no banner.
   *  - `errorReporting`: uncaught errors, unhandled rejections, render errors (the route error boundaries),
   *    worker errors and, in the desktop app, Rust panics go to `Platform.reportError` with breadcrumbs, scrubbed
   *    of personal data (src/app/lifecycle/errors). Out of the box the report only reaches the platform log;
   *    wire a vendor (Sentry or similar) by replacing the sink (docs/recipes/wire-crash-reporting.md). Off: no handlers.
   *  - `autoUpdate`: the desktop app checks its update feed (the Tauri updater; stable or beta channel), downloads
   *    a signed update and offers a restart (src/app/lifecycle/updates); the "Update required" screen runs it at
   *    once. Off here: only the desktop production build turns it on (config/build-capabilities.ts), so the web,
   *    hub, e2e and phone builds, the dev servers and the tests keep it off. The feed and the release key's public
   *    half are in src-tauri/tauri.conf.json (docs/recipes/ship-desktop-updates.md). Off: no updater plugin call,
   *    no prompt.
   * Remove for good: delete src/app/lifecycle/<part>/ and its mount in src/app/shell/essentials.tsx, its copy
   * block in src/copy/en/lifecycle.ts and tests/unit/lifecycle/<part>*, then the switch; for `statusChecks` also
   * src/api/contract/lifecycle.ts (and its http/mock fragments, `pnpm contract:openapi`); for `autoUpdate` also the
   * updater plugin (docs/recipes/ship-desktop-updates.md › Remove it).
   */
  lifecycle: {
    statusChecks: true as boolean,
    errorReporting: true as boolean,
    autoUpdate: false as boolean,
  },
  /**
   * The Agents tab (src/features/agents): one switch per view or settings section, each with its UI, its requests
   * and its commands. Off: that view's tab (`?view=`), its settings section or its palette command is gone and its
   * endpoints are never called (tests/unit/features/agents/capabilities-off.test.tsx); with every view off the tab
   * shows its empty state. The chat's own agent controls are `chat.temporary`, `chat.assistantPicker`,
   * `chat.promptInsert`, `chat.contextTools` and `chat.usage`.
   *  - `runs`: background agent runs — start a long task, a run list with status and progress, the run's steps and
   *    result; the server notifies when one ends (the notification center).
   *  - `assistants`: custom assistants (presets): instructions, tools, knowledge and a default model.
   *  - `spaces`: spaces — instructions and files shared by the conversations created in them.
   *  - `knowledge`: knowledge bases — upload documents, follow their indexing.
   *  - `prompts`: the prompt library — save, edit, share and delete prompts.
   *  - `memory`: what the assistant remembers — edit, forget one, forget all.
   *  - `connectors`: connectors (MCP servers) — add one (URL, sign-in method), authorize it, its tools and their
   *    permissions.
   *  - `tools`: the tool registry — every built-in and connector tool with its permission (allow / ask / never).
   *  - `personalization`: Settings → Personalization — custom instructions and the memory switch.
   *  - `import`: Settings → Import — conversations from a ChatGPT or Claude export file, parsed on the device in a
   *    worker, previewed, then imported.
   * Remove one for good: docs/recipes/remove-agent-tools.md. The whole tab: `pnpm feature:remove agents`.
   * @feature agents
   */
  agents: {
    runs: false as boolean,
    assistants: true as boolean,
    spaces: false as boolean,
    knowledge: true as boolean,
    prompts: false as boolean,
    memory: true as boolean,
    connectors: false as boolean,
    tools: false as boolean,
    personalization: true as boolean,
    import: false as boolean,
  },
  /**
   * The Lab (src/features/lab): the AI workbench. Which modules it hosts is config/workbench.ts, not a switch here.
   *  - `compare`: the Compare module — one prompt answered by two or three models side by side, streaming (each
   *    column a temporary conversation, so nothing lands in the history). Off: no Compare module, no request.
   * Who may open the Lab is `workbench.access` (the workbench's, so it outlives this tab).
   * Remove for good: delete src/features/lab/CompareView.tsx, its module in src/features/lab/modules.ts, the
   * `lab.compare` copy and its tests, and its config/workbench.ts line; then this group. The whole tab:
   * `pnpm feature:remove lab`.
   */
  lab: {
    compare: true as boolean,
  },
  /**
   * Help and feedback (src/app/help; the library's Help parts, packages/ui/src/Help; content in help/ and CHANGELOG.md).
   *  - `center`: the help center — searchable articles from the markdown files in help/ (or a CMS behind
   *    `GET /v1/help/articles`, config/help.ts › HELP_SOURCE), in a panel over the page (`?help`, `?help=<id>`),
   *    opened by the "?" in every page header, Settings › Help and the command palette. Off: no "?" button, no
   *    panel, no article is bundled or requested.
   *  - `contextual`: the "?" opens the article for the page on screen (the feature manifest's `help` ids, else
   *    the articles whose front matter names the feature). Off: it always opens the help center's home.
   *  - `feedback`: Send feedback — category, message, optional diagnostics shown exactly as sent
   *    (`POST /v1/feedback`, `?feedback`). Off: no form, no entry point, no request.
   *  - `feedbackScreenshot`: attach a screenshot to feedback through the uploads API. Off: text only.
   *  - `whatsNew`: What's new — the release notes (from CHANGELOG.md, or `GET /v1/changelog`, config/help.ts),
   *    an unread dot on its entry points, opened once after an update (`WHATS_NEW.autoOpen`), Mark all as read. In a
   *    build with people, once per person: what they read is in their account (`GET`/`PATCH /v1/settings/whats-new`).
   *    Off: no dialog, no dot, nothing stored or asked for, the changelog is not bundled.
   * Remove for good: docs/recipes/write-help-articles-and-changelog.md › Remove help.
   */
  help: {
    center: true as boolean,
    contextual: true as boolean,
    feedback: true as boolean,
    feedbackScreenshot: true as boolean,
    whatsNew: true as boolean,
  },
  /**
   * Personalisation: how the app looks and moves for each person (src/app/personalize, src/theme/personalize-*;
   * the library's Personalize parts, packages/ui/src/Personalize). Applied before the first paint by theme-boot.
   *  - `accessibility`: Settings › Accessibility — reduced motion (system / reduce / full), high contrast (a token
   *    set derived from the brand that meets a higher contrast bar), text size (steps on the type tokens),
   *    underlined links and a stronger focus ring. Off: no section, stored choices are ignored, and the app follows
   *    the OS (prefers-reduced-motion, prefers-contrast) as before.
   *  - `readingFont`: the reading-font option of that section (the brand's `personalization.readingFont`, loaded
   *    only when chosen). Off: no option, the font is never loaded.
   *  - `themes`: Settings › Appearance › Theme — the brand variants the brand file marks user-selectable
   *    (`personalization.themes`), as cards with light and dark previews. Off: no picker, the main brand only.
   *  - `sync`: the choices follow the signed-in person to other devices (`GET`/`PATCH /v1/settings/display`);
   *    the device keeps a copy for the pre-paint and offline start. Off: device-local only, no request.
   * Remove for good: docs/recipes/accessibility-settings.md › Remove personalisation (themes:
   * docs/recipes/add-a-user-selectable-theme.md › Remove the theme picker).
   */
  personalize: {
    accessibility: true as boolean,
    readingFont: true as boolean,
    themes: true as boolean,
    sync: true as boolean,
  },
  /**
   * Trust and safety (src/app/moderation; contract src/api/contract/moderation.ts; the reasons, severities and the
   * moderation contact in config/moderation.ts). What app stores ask of an app with user-generated content (report,
   * block, a contact; docs/recipes/moderation-and-safety.md › App-store checklist). The backend decides and enforces
   * everything; these switches only build the app's side of it.
   *  - `report`: Report on messages (messenger and assistant replies), people, apps and files: a reason from the
   *    registry, details, "also block", a confirmation, and the user's own reports with their status (Settings ›
   *    Your reports). Off: no Report action, no report request, no section.
   *  - `blockMute`: block a person (their messages collapse to "Message from a blocked user · Show", their direct
   *    conversations leave the list, nothing of theirs notifies) and mute a conversation, a channel or a person
   *    (notifications only); Settings › Blocked people with Unblock. Off: no Block or Mute action, no blocks or mutes
   *    request, every message shows as sent.
   *  (The case queue was the admin console's Moderation section: it went with the admin group in L.11.)
   *  - `outputSafety`: the assistant's flagged replies (`Message.safety`, from the backend's classifier): a warning
   *    banner, blurred content with "Show anyway", or a withheld notice, on the one chat's rows
   *    (src/app/chat-surface/FlaggedReply.tsx). Off: `safety` is ignored and every reply shows as it came (the
   *    server may still withhold one: its content is then empty).
   * Remove one for good: docs/recipes/moderation-and-safety.md › Remove a piece. All of it: delete src/app/moderation/,
   * its branches in src/features/chat and src/features/admin, the moderation contract fragments, config/moderation.ts
   * and `moderation` copy, then this group.
   */
  moderation: {
    report: false as boolean,
    blockMute: false as boolean,
    outputSafety: true as boolean,
  },
  /**
   * Reach: getting people back into the app (docs/recipes/push-and-deep-links.md: every piece, the backend's
   * checklist, and how to remove each for good).
   *  (Web push and the notification preferences went with the push group in L.11: REMOVED_GROUPS.push.)
   *  - `deepLinks`: one link router (src/app/deep-links) from the features' manifest `links`: `/l/<kind>/<id>` on the
   *    web (the universal / app link paths), `<brand-slug>://<kind>/<id>` in the desktop app (tauri-plugin-deep-link),
   *    "Copy link" on messages and documents. Unknown links land on the not-found page; nothing redirects off the
   *    app. Off: no `/l/` route, no Copy link, the desktop app forwards no scheme URL.
   *  - `shareTarget`: the installed web app is a share target (`share_target` in the web manifest): text, links and
   *    files shared to it reach the service worker's `share-target` part, then a "Share to…" picker (new chat, a
   *    conversation, Documents, Files; only the tabs that ship). Default OFF: it needs the service
   *    worker. Off: no `share_target`, no share part, no share page.
   */
  reach: {
    deepLinks: true as boolean,
    shareTarget: false as boolean,
  },
  /**
   * The brand's moments in the running app (the mark and the watcher; packages/ui/src/Intro, packages/ui/src/Watcher);
   * the gallery always shows them all.
   *  - `intro`: the app's opening (IntroSequence, mounted by the shell through src/app/intro): the mark on a splash
   *    while the first page loads, then a short fade (about 200 ms); any key or press skips it and pointer input
   *    passes through as it fades. `'first-launch'`: once on this device (remembered in `app.v1.intro`);
   *    `'every-launch'`: once per launch (a desktop start, a browser tab's session: a reload does not replay it);
   *    `'off'`: never (no splash). Dev and e2e builds play it only with `?intro` (and then always), so the dev
   *    server, the gallery and the test suites are never covered.
   *  - `introOnDeepLinks`: also play it when the app starts on a link to something other than the home tab (a
   *    conversation, a document, `?settings`…). Off: such a start shows its content at once.
   *  - `moments`: the watcher at the template's brand moment instead of static art: the not-found page, where it
   *    looks around once and rests (07-graphics › The watcher). Off: the static Illustration.
   * Remove for good: delete src/app/intro/ and its use in src/app/shell/AppShell.tsx (the IntroSequence frame), the
   * `watcher` prop in src/app/NotFound.tsx, `intro` in config/storage-keys.ts and tests/unit/shell/intro*.test.ts*,
   * then this group; packages/ui/src/Intro can go with `pnpm component:remove` per component once nothing uses it.
   */
  mascot: {
    intro: 'first-launch' as 'first-launch' | 'every-launch' | 'off',
    introOnDeepLinks: false as boolean,
    moments: true as boolean,
  },
  /**
   * Export (src/app/export): a conversation or a document leaves the app as a file, made on the device from what
   * the API already answers (no export endpoint). The ExportDialog (packages/ui/src/Export) picks the format and what to
   * include; files download where the platform can save them (`Platform.saveFile`) and are copied elsewhere.
   *  - `conversations`: "Export…" in a conversation's More menu: Markdown (metadata, attachments as links, code,
   *    thinking, tool calls and sources, each optional) or JSON (the contract's `Conversation` and `Message`
   *    shapes). Off: no menu item, no export request.
   *  - `documents`: "Export…" on a document's page: Markdown (as stored) or HTML (rendered by the markdown
   *    worker's sanitizing pipeline). Off: no action.
   *  - `pdf`: a PDF choice in both dialogs, which opens the print view (`/print/<kind>/<id>`, outside the shell;
   *    the library's print stylesheet) whose "Save as PDF" opens the system print dialog. Off: no PDF choice, no
   *    print route.
   * Remove for good: docs/recipes/export-formats.md › Remove export.
   */
  export: {
    conversations: true as boolean,
    documents: true as boolean,
    pdf: true as boolean,
  },
  /**
   * The coding workspace (the Code API, src/api/contract/code.ts) and the Code tab (src/features/code, keyed by this
   * group's id; `pnpm feature:remove code` keeps the group, which the chat timeline, local mode and brand-sync read
   * too). Architecture and security model: docs/coding-architecture.md.
   *  - `enabled`: the whole workspace. Off: the app makes no code request, the mock backend answers every code
   *    endpoint `unavailable`, and the in-memory sandbox, the sample project and the mock agent are dead code the
   *    api worker's build drops (tests/unit/code/capabilities-off.test.ts).
   *  - `localMode`: desktop only, default ON (L.15: the release is local only, 2026-11-17). The desktop app's
   *    backend is its own engine (src/app/local-engine.ts: a desktop production build uses the http backend against
   *    it, `resolveApiMode`), and agent sessions can run their tools on a folder the user grants, through the app's
   *    own Rust tool host (`toolHost: 'client'`; src-tauri/src/local_mode.rs, src/app/code/local): Settings › Local
   *    folders grants a folder per project in the native picker and sets its local mode, test command and git hooks.
   *    The web build ignores it (the LAN page is the engine's own page). Off: no section, no local engine, and the
   *    desktop commands answer `not-enabled` (`pnpm brand:sync` writes the switch into src-tauri/brand.gen.json).
   *    The release defaults it belongs to (scripts/verify-release-defaults.test.ts) and the threat model:
   *    docs/recipes/enable-local-mode-safely.md.
   *  - `terminal`, `git`, `tests`: those tools and panels. Off: new agent sessions leave the matching toolset out
   *    (`commands`, `git`, `tests`: the agent never runs, commits or tests), and the Code tab shows no terminal, git
   *    panel (changes, commits, branches) or test panel, and its palette offers no "New terminal" / "Run the tests";
   *    `terminal` off also takes the chat's Terminal switch away (terminal mode: no `getCodeSessionTerminal` request).
   *  - `languageServer`: diagnostics, hover, completion and go-to-definition through the backend's language-server
   *    proxy (realtime `code.lsp.*`). Off: no diagnostics request, no `code.lsp.*` action is ever sent.
   * Read sites: `codeWorkspaceSwitches()` (src/app/code/switches.ts) for the app, and `enabled` in the mock backend
   * (src/api/worker/mock-backend.ts, src/api/worker/mock/code.ts). Remove for good: docs/recipes/connect-a-sandbox-backend.md
   * › Remove the coding workspace.
   * @feature code
   */
  code: {
    enabled: true as boolean,
    localMode: true as boolean,
    terminal: true as boolean,
    git: true as boolean,
    tests: true as boolean,
    languageServer: true as boolean,
  },
  /**
   * The Integrations tab (src/features/integrations).
   *  - `directory`: the integrations directory — browse, search and filter outside services and plugins, install one
   *    after its consent screen (what it can read or do), configure it, uninstall it. Off: no Directory view, no
   *    request to the directory endpoints. Installed plugins stay manageable under `plugins.runtime`.
   * Remove for good: delete src/features/integrations/views/Directory*.tsx and its view entry, its copy and tests,
   * then this group. The whole tab: `pnpm feature:remove integrations` (the plugin runtime keeps the plugin API).
   */
  integrations: {
    directory: true as boolean,
  },
  /**
   * Plugins (src/app/plugins): third-party code in the apps sandbox (an opaque-origin frame, or the user-content
   * origin APPS_ORIGIN) that plugs into the app through the extension points its manifest declares — ⌘K commands,
   * side panels, message actions, settings sections and chat tools — and reaches it only through the
   * permission-checked plugin bridge (packages/ui/src/Plugins). Read by the shell, the chat, the settings dialog and the
   * Integrations tab, so `pnpm feature:remove integrations` keeps it while they read it.
   *  - `runtime`: installed plugins load and contribute. Off: no plugin request, no sandbox frame, no extension
   *    point; the Integrations tab has no Plugins view.
   *  - `devMode`: dev and e2e builds only (`__DEV_SURFACES__`): load a plugin's manifest and bundle from files, to try
   *    it before publishing (docs/recipes/write-a-plugin.md). Off, or in a production build: no loader. The loader is
   *    the Integrations tab's (@feature integrations).
   * Remove for good: delete src/app/plugins/ and its mounts (src/app/shell/essentials.tsx, the palette, the settings
   * dialog, the chat's message actions), packages/ui/src/Plugins (`pnpm component:remove` each), the plugin endpoints of the
   * integrations API, `src/api/contract/plugin-*.ts`, the `plugins` copy, tests/unit/plugins, then this group.
   */
  plugins: {
    runtime: true as boolean,
    devMode: true as boolean,
  },
  /**
   * 3D views (packages/ui/src/ThreeD: Scene3D and ModelViewer over three.js and @react-three/fiber, one lazy chunk loaded the
   * first time a 3D view mounts; never in the entry or a route chunk). Purposeful only: a model someone opened, not
   * decoration (docs/design-bible/07-graphics.md › 3D).
   *  - `enabled`: the master switch. Off: no 3D view anywhere and no model request; every use below reads it too.
   *  - `modelViewer`: Files previews `.glb` / `.gltf` files in their details sheet (orbit, zoom, reset, wireframe,
   *    environment light, a grid floor, the model's stats), the bytes through the media proxy (`fetchModel`,
   *    `GET /v1/media/proxy/model`). Off: a model file shows its details like any other file; no model request.
   *    No off-state test: the Files tab is not in this build, so nothing reads it until a files surface returns.
   *  - `appsBlock`: the Apps `model` block (a 3D model from an https URL) renders and the builder offers it. Off: the
   *    builder does not offer it, a document's model blocks render nothing and no model request is made.
   * Remove for good: docs/recipes/add-a-3d-view.md › Remove 3D (packages/ui/src/ThreeD, the model block, the Files preview,
   * the `proxyModel` endpoint, the three and @react-three/fiber dependencies), then this group.
   */
  threeD: {
    enabled: true as boolean,
    modelViewer: true as boolean,
    appsBlock: true as boolean,
  },
  /**
   * Overlays (packages/ui/src/Overlay, Popout, Modal; the decision table: docs/design-bible/10-patterns.md › Overlays).
   *  - `agentRequiredModals`: an AI or agent may open a `required` (blocking) Modal directly through
   *    `useAgentModal()` (src/app/overlays/agent-modal.ts). Default OFF, and keep it off unless your product truly
   *    needs it: an agent's request that would block the user goes through an approval (Wave 6Q) or a non-intrusive
   *    Popout instead, and `useAgentModal().open()` refuses a `required` config with a ModalPolicyError. On: agents'
   *    `required` modals queue like the user's (one at a time, by priority).
   * Remove for good: delete src/app/overlays/agent-modal.ts and its test (tests/unit/overlays), the `origin` /
   * `allowAgentRequired` options of `modal.open` (packages/ui/src/Modal/store.ts), then this group.
   */
  overlays: {
    agentRequiredModals: false as boolean,
  },
  /**
   * Approvals (Wave 6Q): an agent, model, automation or plugin asks before it acts, and a person approves, edits or
   * rejects the exact arguments (`approval_request` parts, the approvals API, packages/ui/src/Approval). The center is the
   * Approvals feature (src/features/approvals); the cards, the chat and the mail gate read this group too, so
   * `pnpm feature:remove approvals` keeps it while they do. Wire a server: docs/recipes/connect-an-approvals-backend.md.
   *  - `inChat`: a reply's `approval_request` parts draw an ActionApprovalCard that decides in place
   *    (`respondToApproval`). Off: those parts are ignored in the chat (the center still lists them).
   *  - `inbox`: the center opens from a shell inbox button (next to Notifications, with the pending count) instead of
   *    a tab in the rail. Off (default): an Approvals tab with a count badge.
   *  - `bulkApprove`: select several low-risk requests and approve them at once (`respondToApprovals`). Off: one at a
   *    time only. Medium and higher risk is never bulk-approved, whatever this says.
   *  - `trustPolicies`: Settings › Approvals — trust levels (autonomous / ask for risky / ask for everything / dry
   *    run) per model, agent or tool, per-tool overrides, spend and rate caps, quiet hours, routing and escalation.
   *    Off: no section and no policy request; the server's policies still apply.
   *  - `oneTap`: a low-risk request's notification carries an Approve button (when the routing allows one-tap too).
   *    Medium and higher risk always opens the request (and asks for recent sign-in), whatever this says.
   *  - `agentMail`: an agent's mail send waits for an approval of the exact draft (an `email` preview) instead of being
   *    refused (src/features/mail/mail-send.ts). Off: agent sends are refused.
   * Remove for good: `pnpm feature:remove approvals`, then delete packages/ui/src/Approval (`pnpm component:remove` each), the
   * `approval_request` branches in the chat, the approvals gate in mail-send.ts, then this group.
   * @feature approvals
   */
  approvals: {
    inChat: true as boolean,
    inbox: false as boolean,
    bulkApprove: true as boolean,
    trustPolicies: true as boolean,
    oneTap: true as boolean,
    agentMail: true as boolean,
  },
  /**
   * The project index (server/features/knowledge-bases, docs/architecture/knowledge-index.md): every tracked text file
   * of a code project searchable by words, meaning and symbol, scoped to its systems, then reranked.
   *  - `codeIndex`: index every code project (background jobs, a re-index of each project at start) and search it
   *    from the `search_knowledge_bases` tool and the Knowledge panel. Off: no index job is queued, no index
   *    endpoint answers (they are `unavailable`), chats and tools search uploaded documents only, as before.
   *  - `systems`: detect a project's systems and tag files with them, so a search can be narrowed to one or several
   *    (`list_systems`, `what_touches`, …; the panel's Systems tab). Off: no detection or tagging job, the system
   *    tools and endpoints are absent, a search ignores `systems`.
   *  - `rerank`: send the fused candidates to the reranker (Fireworks by default; vendor blocks, the AI policy and
   *    a daily cap apply). Off: the fused order stands and the report says reranking is off; no request leaves.
   * Remove for good: docs/architecture/knowledge-index.md › Removing it.
   */
  knowledge: {
    codeIndex: true as boolean,
    systems: true as boolean,
    rerank: true as boolean,
  },
  // @gen:capabilities (new capability groups go above this line)
} as const;

export type Capabilities = typeof CAPABILITIES;

/**
 * A capability group removed for good (L.11, strip step 5: the app is local only, one person, no sign-in). Each
 * entry is the recipe that removed it, written so it applies alone: `paths` are what it deleted (a folder ends in
 * `/`; `*` stands for one path segment, a locale), `copy` the catalog modules it deleted in every locale
 * (src/copy/<locale>/<stem>.ts), `kept` where the pieces other code still needed went first, and `steps` the
 * edits besides deleting. No path of one recipe lies inside another's, and `touches` names the other groups whose
 * files it must edit when it is applied without them, so each recipe applies alone.
 * scripts/check-local-frontend.ts reads this list: no kept frontend file may import a removed path, and none may
 * come back (its test plants each group's import and proves it refused, one group at a time).
 */
export interface RemovedGroup {
  /** What the group was. */
  readonly what: string;
  readonly paths: readonly string[];
  readonly copy: readonly string[];
  /** The capability switches it removed (`group.switch`). */
  readonly switches: readonly string[];
  /** The route ids it removed (src/app/route-paths.ts). */
  readonly routes: readonly string[];
  readonly kept: readonly string[];
  readonly steps: readonly string[];
  /**
   * The other removed groups whose files imported this one before the strip: applied alone, the recipe also edits
   * those files (scripts/check-local-frontend.ts › importersOf names them; its test holds this list to the tree
   * before the strip).
   */
  readonly touches: readonly string[];
}

export const REMOVED_GROUPS = {
  auth: {
    what: 'Sign-in, sign-up, the password and email-code pages, onboarding and the session events (src/app/shell/auth).',
    paths: ['src/app/shell/auth/'],
    copy: ['auth'],
    switches: ['auth.mode', 'auth.onboarding'],
    routes: ['signIn', 'signUp', 'forgotPassword', 'resetPassword', 'verifyEmail', 'welcome'],
    kept: [
      'src/api/contract/auth.ts keeps only getSession (the local identity: server/features/auth/local.ts answers it); the token transport is gone (L.13: the launch token is the bearer, no refresh)',
      'src/api/worker/http/auth.ts keeps sessionSchema (the engine answers with it) and getSession',
      'src/app/shell/account/local-person.ts reads the local person from getSession',
    ],
    steps: [
      'src/app/router.tsx: no auth layout route, no AuthGuard (root is AppShell)',
      'src/app/shell/essentials.tsx: no session events',
      'src/app/shell/command-palette/CommandPaletteDialog.tsx: no Sign out command',
      "src/app/personalize/sync.ts: the record is always the one person's",
      'src/app/route-paths.ts: the auth segments, RETURN_PARAM, AUTH_MODE_PARAM, EMAIL_PARAM and paths.auth',
      'slim the auth contract, its http and mock fragments and src/mocks/auth.mock.ts to the session',
    ],
    touches: ['cliDevices', 'orgs', 'privacy', 'profile', 'security'],
  },
  orgs: {
    what: 'Organisations: switching, creating, invitations by email and the invite landing, the membership and its permission checks (src/app/orgs).',
    paths: [
      'src/app/orgs/',
      'src/api/contract/orgs.ts',
      'src/api/worker/http/orgs.ts',
      'src/api/worker/mock/orgs.ts',
      'src/api/worker/mock/org-store.ts',
      'src/mocks/orgs.mock.ts',
    ],
    copy: ['orgs'],
    switches: ['orgs.switcher', 'orgs.invites', 'workbench.access'],
    routes: [],
    kept: [
      "src/api/contract/permissions.ts: PERMISSIONS, Permission and BUILT_IN_ROLE_PERMISSIONS (the server's principal speaks them)",
      "src/api/worker/mock/workspace-store.ts and src/mocks/workspace.mock.ts: the mock's one workspace (its id, the people a project adds, project invitations, the audit log)",
    ],
    steps: [
      'src/app/shell/AppShell.tsx: no InviteGate',
      'src/app/shell/settings-sections.ts: no Organisations section',
      'src/app/workbench/access.ts: the Lab always opens (no lab.access check)',
      'src/features/chat/sharing/ShareAction.tsx: the one person may share',
      'the mocks (projects, sharing, approvals, moderation): the workspace store, no permission checks',
    ],
    touches: ['admin', 'auth', 'developers', 'privacy'],
  },
  admin: {
    what: 'The admin console tab: members, roles, invitations, organisation settings, the audit log, the moderation queue (src/features/admin).',
    paths: [
      'src/features/admin/',
      'src/api/contract/admin.ts',
      'src/api/worker/mock/admin.ts',
      'src/mocks/admin.mock.ts',
      'src/api/worker/http/admin.ts',
    ],
    copy: ['admin'],
    switches: ['admin.auditLog', 'admin.customRoles', 'moderation.queue'],
    routes: ['admin'],
    kept: [
      'src/api/contract/audit.ts, src/api/worker/http/audit.ts, src/api/worker/mock/audit.ts and src/mocks/audit.mock.ts: the audit endpoints the kept audit module serves (no screen: Intake)',
      'src/app/governance/: Settings › Governance and Settings › Missing tools (owner: keep governance for one person; compute quotas went with quotas)',
      'src/app/ai-accounts/modules.ts: the AI accounts workbench modules, now contributed by the Lab',
    ],
    steps: [
      'config/features.ts and src/app/features/manifests.ts: no admin feature',
      'src/app/route-paths.ts: no admin segment',
      'src/app/shell/settings-sections.ts: the governance and missing-tools sections',
      "config/workbench.ts: the accounts modules are the Lab's (@feature lab)",
    ],
    touches: [],
  },
  serverAdmin: {
    what: "The server admin's sections of the admin console: server admins, person grants, the default AI pool and storage limits (src/features/admin/server, inside the console).",
    paths: [
      'src/api/contract/server-admin.ts',
      'src/api/worker/mock/server-admin.ts',
      'src/mocks/server-admin.mock.ts',
      'src/api/worker/http/server-admin.ts',
    ],
    copy: ['serverAdmin'],
    switches: [],
    routes: [],
    kept: [
      'src/api/contract/storage-limits.ts, src/api/worker/http/storage-limits.ts, src/api/worker/mock/storage-limits.ts and src/mocks/storage-limits.mock.ts: the storage-limit endpoints the kept storage module serves (no screen: Intake)',
    ],
    steps: [
      'its screens (src/features/admin/server/) lived inside the console: the admin recipe deletes them; alone, delete that folder and its four sections in AdminPage.tsx',
    ],
    touches: ['admin'],
  },
  security: {
    what: 'Account security: two-factor, passkeys, sessions, the sign-in history, CAPTCHA and the re-authentication gate (src/app/security).',
    paths: [
      'src/app/security/',
      'src/api/contract/security.ts',
      'src/api/worker/http/security.ts',
      'src/api/worker/mock/security.ts',
      'src/api/worker/mock/security-store.ts',
      'src/mocks/security.mock.ts',
      'src/platform/web-passkeys.ts',
    ],
    copy: ['security'],
    switches: [
      'security.twoFactor',
      'security.passkeys',
      'security.sessions',
      'security.loginHistory',
      'security.captcha',
    ],
    routes: [],
    kept: [],
    steps: [
      'src/platform/types.ts and web.ts: no passkeys on the platform',
      'src/app/approvals/use-decide.ts and the approvals mock: no re-authentication before a decision',
      'src/app/mcp-connections/: no step-up before a write scope',
    ],
    touches: ['auth', 'cliDevices', 'developers', 'privacy'],
  },
  privacy: {
    what: 'Privacy and compliance: the consent banner, your data, account deletion, retention, the legal pages and their acceptance (src/app/privacy).',
    paths: [
      'src/app/privacy/',
      'src/api/contract/privacy.ts',
      'src/api/worker/http/privacy.ts',
      'src/api/worker/mock/privacy.ts',
      'src/mocks/privacy.mock.ts',
    ],
    copy: ['privacy'],
    switches: [
      'privacy.consentBanner',
      'privacy.dataExport',
      'privacy.accountDeletion',
      'privacy.retention',
      'privacy.legalPages',
      'privacy.legalAcceptance',
    ],
    routes: ['legal', 'accountDeletion'],
    kept: ['src/app/analytics/consent.ts keeps its on-device answer'],
    steps: [
      'src/app/router.tsx: no privacy layout route',
      'src/app/shell/AppShell.tsx: no ConsentHost, no LegalGate',
      'src/features/settings/AboutSection.tsx: no privacy footer',
    ],
    touches: ['auth'],
  },
  profile: {
    what: 'The profile (GET /v1/me): the picture, the plan line and the profile header of the settings dialog.',
    paths: [
      'src/app/shell/account/use-profile.ts',
      'src/app/shell/account/ProfileHeader.tsx',
      'src/api/contract/profile.ts',
      'src/api/worker/http/profile.ts',
      'src/api/worker/mock/profile.ts',
      'src/mocks/profile.mock.ts',
    ],
    copy: [],
    switches: [],
    routes: [],
    kept: [
      'src/app/shell/account/local-person.ts: the local person (getSession) and initialsOf',
      'src/mocks/person.mock.ts: the sample person and picture the other mocks use',
    ],
    steps: ['the account menu, tours, calls and the messenger read the local person'],
    touches: ['admin', 'auth', 'orgs', 'presence', 'serverAdmin'],
  },
  developers: {
    what: 'The Developers tab: API keys, OAuth apps, webhooks and their delivery log, the API reference (src/features/developers).',
    paths: [
      'src/features/developers/',
      'src/api/contract/developers.ts',
      'src/api/worker/http/developers.ts',
      'src/api/worker/mock/developers.ts',
      'src/mocks/developers.mock.ts',
    ],
    copy: ['developers', 'developers.manifest'],
    switches: ['developers.apiKeys', 'developers.oauthApps', 'developers.webhooks', 'developers.apiDocs'],
    routes: ['developers'],
    kept: [
      'src/app/mcp-connections/: Settings › Claude Code connections (the kept mcp module), named projects only; its copy is src/copy/<locale>/mcpConnections.ts',
      "HttpHeader is src/api/contract/common.ts's (the webhook sender records them)",
    ],
    steps: ['config/features.ts and src/app/features/manifests.ts: no developers feature'],
    touches: [],
  },
  push: {
    what: "Web push and the notification preferences matrix (src/app/push), the service worker's push part and the platform's push.",
    paths: [
      'src/app/push/',
      'src/api/contract/push.ts',
      'src/api/worker/http/push.ts',
      'src/api/worker/mock/push.ts',
      'src/mocks/push.mock.ts',
      'src/platform/web-push.ts',
      'src/platform/service-worker/push.ts',
    ],
    copy: [],
    switches: ['reach.webPush', 'reach.notificationPreferences'],
    routes: [],
    kept: [
      "NOTIFICATION_CHANNELS and the preference shapes are src/api/contract/notifications.ts's (the server reads them)",
    ],
    steps: [
      'src/platform/service-worker/parts.ts, service.worker.ts and src/app/offline/parts.ts: no push part',
      'src/app/deep-links/DeepLinkHost.tsx: no notification links',
    ],
    touches: [],
  },
  presence: {
    what: 'Presence and handoffs in a shared session (who else is here, offer it to a colleague).',
    paths: [
      'src/api/contract/presence.ts',
      'src/api/worker/http/presence.ts',
      'src/api/worker/mock/presence.ts',
      'src/mocks/presence.mock.ts',
    ],
    copy: [],
    switches: [],
    routes: [],
    kept: ['the Forks tab keeps its lineage, forks and replays (src/features/code/views/forks: nobody else is here)'],
    steps: ['src/features/code/views/forks/ServedWorkTogether.tsx and api-source.ts: no presence beat, no handoffs'],
    touches: [],
  },
  cliDevices: {
    what: 'Paired terminals: `cuck login` and `cuck logout` (a device key approved in Settings › Devices) and that settings section.',
    paths: [
      'src/app/devices/',
      'src/api/contract/cli-devices.ts',
      'src/api/contract/cli-device-signing.ts',
      'src/api/worker/http/cli-devices.ts',
      'src/api/worker/mock/cli-devices.ts',
      'src/mocks/cli-devices.mock.ts',
      'packages/cli/src/login/',
      'packages/cli/src/auth.ts',
    ],
    copy: ['devices'],
    switches: [],
    routes: [],
    kept: ["the CLI attaches to the app folder's engine with its launch token (L.10): no sign-in"],
    steps: [
      'packages/cli/src/main.ts, args.ts and help.ts: no login or logout (named, they exit 2 as unknown commands)',
      'packages/cli/src/tui/commands.ts and packages/ui/src/commands/definitions.ts: no /login',
      'packages/cli/src/connect.ts and doctor.ts: no device key',
    ],
    touches: [],
  },
} as const satisfies Readonly<Record<string, RemovedGroup>>;

export type RemovedGroupId = keyof typeof REMOVED_GROUPS;
