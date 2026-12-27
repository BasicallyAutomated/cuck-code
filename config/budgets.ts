/**
 * Bundle size budgets for the production web build, enforced by `pnpm check:size` (scripts/check-size.ts, part
 * of `pnpm check:bundles` and CI). Values are gzip kB (1000 bytes): the measured size + 10% (at least + 1 kB),
 * rounded up (lazy chunks to half a kB, the rest to a whole kB). A lazy chunk's size is its LOAD: its chunk and the
 * shared chunks it loads, so removing a tab (`pnpm feature:remove`) needs no budget edit. Raising one is a reviewed
 * decision: do it in the commit that causes the growth and say why. A removed chunk's budget is reported as stale;
 * `pnpm feature:remove` deletes a removed tab's line.
 */
export interface SizeBudgets {
  /** Per chunk: `entry`, `shared`, `css`, `worker:<name>`, or a lazy chunk's source path. */
  readonly chunks: Readonly<Record<string, number>>;
  /** A lazy chunk with no budget of its own (a new feature's route.tsx) gets this one (its load, like the others). */
  readonly lazyDefault: number;
}

export const SIZE_BUDGETS: SizeBudgets = {
  chunks: {
    // Main thread, before first paint (measured 246.5 kB, one chunk): React, router, query, the shell (auth guard,
    // bell, palette host) and the library components it renders, the copy catalog, the markdown client. It was
    // 361.2 kB while package.json had no `sideEffects` field: the bundler had to keep every module the packages/ui/src
    // barrel re-exports, so the whole library sat in the entry. Declaring which modules have effects
    // (tests/node/side-effects.test.ts) lets each lazy chunk take only the components it renders; the gallery's
    // sample copy is stubbed out of production (vite.config.ts) for another 9 kB.
    // The integration of Waves 6A, 7, 8 and 9 measured 292.3 kB (+20.3): each wave alone fit the 272 kB headroom, but
    // every one added to what the start path carries for all tabs — the English catalog (src/copy/en: apps,
    // collaboration, billing, media, platform; 86 kB raw, the largest part), the API contract's endpoint tables and the
    // shell services behind switches (billing's plans host, tours, analytics, flags, the organisation query, the call
    // and voice hosts). Splitting the catalog per tab is the way back down (docs/backlog.md › Performance).
    // With 6C, 6F, 6S, 6R and Wave 5 merged: measured 319.9 kB (+12.9). The same two causes, five tabs' worth: their
    // copy modules (developers, integrations, the platform vocabulary, plugins, finance, spreadsheets, rich text, the
    // coding library's `ui.code`), about 50 new icons in the registry, their manifests and commands, and Wave 5's
    // local-tools glue. Budget = measured + ~5%.
    // Round 2 of the Wave 10/11 integration (help and personalisation, account security, privacy, moderation and
    // reach, roles and invites, the mascot's intro, Mail, export) measured 337.8 kB (+32): again each slice fit alone.
    // What they add to the start path, by source: the slices' English catalogs (moderation, privacy, security, help,
    // export, reach, personalise: about 25 kB raw) and the ui catalog's new parts, the contract fragments (Mail's 63
    // endpoint definitions: 9 kB raw), and the hosts that must run before the first page (the help button and panel
    // host, consent and the updated-terms gate, the deep-link router, web push, the personalisation controller, the
    // intro's playback driver, the passkey adapter). No library came along: the catalog split is still the way down.
    // Rounds 1 and 2 combined: measured 363.0 kB, the two rounds' growth added (319.9 and 337.8 measured apart).
    // Round 3 (perf): measured 344.3 kB (−18.7): each tab's English catalog loads with the tab (src/copy/en/core.ts is
    // what starts; the tabs' modules left: about 75 kB raw); budget = measured + ~2% (the growth guard, config/size-baseline.json,
    // catches anything over 2 kB anyway).
    // Approvals (Wave 6Q): measured 354.0 kB (+5.3): words in the catalog that starts (src/copy/en/core.ts): the
    // library's approval card (ui.approval: presets, risks, statuses, previews, the trust and routing editors), the
    // chat's research run and citations, export's footnotes; the approvals manifest (nav badge, notification kind,
    // links) with its manifest words, the inbox tool beside the bell. The tab's own words load with the tab.
    // Budget = measured + ~0.6%.
    // The AI workbench: measured 354.0 kB (+~2.5 kB of it the workbench: each owner's module list in its manifest,
    // agents 1.1 and lab 0.4, and the placement, address and route synthesis that run before the first page).
    // With both (the workbench merged over Approvals): measured 357.8 kB. Budget = measured + ~0.6%.
    // W3 round 2 batch 3: measured 360.5 kB (+0.5: the Claude Code accounts settings module in config/workbench.ts and
    // the fleet manifest's new wait-reason words, cc42 and cc37). W3 round 3: measured 362.9 kB (+2.0 since the
    // record: the ladder's account and model words (cc/ladder), localMode.network (cc/lan), the local engine's boot
    // choice (cc/desktop), all on the boot path). W3 round 3 batch b: measured 377.5 kB (+14.6: A2.40's account
    // menu at the rail's foot and in the compact header puts the library's Popout menu, and with it Base UI's popover
    // and menu, on the start path; Intake: load the menu on first open to give most of it back). W3 round 4 batch 3:
    // measured 379.8 kB (+0.85 since the record: the contracts the entry carries for presence, project folders,
    // starters, forks and co-editing, cc78, cc72, cc75; the account button's What's-new dot, cc74). W4 round 1: the
    // hub link's contract endpoints and capability switches (+0.5, cc91; its copy and its sign-in button load with
    // its parts).
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 400.3 kB (+19.7 since
    // the record): the English start-up catalog (aiAccounts.manifest +5.0, local-mode +4.3, app-link +2.9 new, ui +1.4,
    // code.manifest +1.2, settings +1.0, ≈ gzip) and the contracts (code +2.7, machines +1.7). The server-access gate
    // and the settings titles read those catalogs at start, so moving them out needs per-section manifests: not an easy
    // win. Budget = measured + ~1% (the growth guard, config/size-baseline.json, re-recorded).
    entry: 404,
    // Other main-thread scripts together (measured 64.5 kB): the chunks lazy routes share (library components two
    // or more routes use, Base UI parts, the form kit, remote pictures, mutations) and the theme boot script
    // (1.7 kB). Grew from 5.9 kB when the library left the entry. Messenger mode (CAPABILITIES.messaging) adds 7.6 kB
    // (measured 72.1 kB; 64.5 kB with it off): its New message dialog uses the form kit other routes share (Combobox,
    // SegmentedControl), now hoisted with them. The chat canvas (CAPABILITIES.chat.canvas) moves DocumentEditor (with
    // its Toolbar and Tabs) here from the documents chunk, as two lazy chunks now use it (Documents and the canvas
    // panel): the same bytes, loaded by whichever opens first (measured 76.3 kB with both). The performance pass
    // adds 6.2 kB (measured 84.1 kB, from 77.9): the route-preload script (1.6 kB, tools/vite-plugin-route-preload,
    // which starts a tab's chunks with the entry) and the calendar's queries chunk (4.7 kB: its range query and the
    // date library it needs, out of the calendar route chunk so the calendar's `prefetch` can load it on intent
    // without the entry carrying it; the calendar route chunk shrank from 13.9 to 10.2 kB, a visit loads both).
    // Wave 6 (agents and tools) adds 5.7 kB (measured 98.7 kB): the parts its lazy views share with each other and
    // with the chat and Lab (ActionBar, FormDialog, MetaLine, RowList, StatusLine, the form kit they hoist).
    // Integrated with Waves 6A, 7, 8 and 9 and de-duplicated: measured 151.5 kB. The dedup moved the card kit (Card,
    // CardHeader, ItemCard, ActionBar, MetaLine), the copy behaviour, ShareDialog and FieldsDialog here once, where
    // each wave had shipped its own copy into its chunks (the waves' own estimates summed to 148 kB before their
    // duplicates were removed and their routes' loads grew by sharing).
    // Apps (Wave 6A) add the app runtime (AppView, the block library over forms, tables, charts, tabs) and its glue
    // (HostedApp, useAppData): three lazy chunks share them — an app's page, the builder and the chat's app panel —
    // so they are hoisted here, loaded by whichever opens first; the item cards.
    // The collaboration wave (7) adds the kit's parts that two or more lazy chunks use (SectionHeader,
    // PersonCell, InviteList, AvatarGroup, DataTable), the organisation permission helper and query every gated
    // surface reads (chat's Share, Projects, Admin, the Organisation settings section), and the mutation toast and
    // feature-link helpers. Voice, video and media (CAPABILITIES.media, Wave 8) add what the chat's media views and
    // the Images tab share (CoverSurface, the shared GenerationCard and its queries, the call controller, the
    // blob-URL loader, Tabs, Select and the Slider the media parts use).
    // Finance (Wave 6F) adds 1.3 kB (measured 160.3 kB): the finance kit's parts two or more of its lazy views use
    // (MoneyText, CategoryIcon, BudgetMeter, RecurringRow, TransactionTable) and its queries and mutation helper.
    // With 6C, 6S, 6R and Wave 5 merged: measured 182.8 kB (+20.8). The Code tab shares the agent part cards, the
    // chat kit's frames and the palette with the chat (Wave 5C measured +33 kB on the old main, part of it already
    // shared here by the dedup); 6C's developer-platform parts its lazy views share (CheckboxGroup, ConfigFields, now
    // also FieldsDialog's renderer, FilterBar, PluginView, the plugin hooks); CodeEditor, now the rich editor's
    // Markdown view too. Budget = measured + ~5%.
    // Round 2 of the Wave 10/11 integration measured 173.9 kB (+15): the parts two or more of its lazy chunks share
    // (the rich-text core Mail's composer and the documents editor load, the export dialog's hook, the re-authentication
    // gate and passkeys, the report flow, consent preferences and the legal document view, OtpField, the invite form
    // and member table the roles editor reuses, TagInput and CountBadge).
    // Rounds 1 and 2 combined: measured 198.1 kB (round 1 +23.8, round 2 +14.9 over the same base).
    // Mail M3 (the tab, compose and its five settings sections) measured 226.4 kB (+22): the mail kit's parts the
    // Mail route and its settings sections both load are hoisted here (the rule editor and its dialog, the mail
    // queries, model and actions, the snippet editor over the rich-text editor, the form and list parts they share).
    // Nothing here loads before Mail or one of its sections opens. Budget = measured + ~5%.
    // Approvals (Wave 6Q) measured 248.7 kB (+10.7): the approval kit the chat, the Code tab and the Approvals tab all
    // load (useApproval, the presets and registries, the preview kinds, the decide hook and the approvals queries), and
    // the citation parts the chat and Documents share. Budget = measured + ~3%.
    // The AI workbench: +2.2 kB measured apart (238.1 kB): WorkbenchNav and WorkbenchPanel (every host),
    // MemoryManager (the Memory module and the settings section both show it).
    // With both: measured 257.5 kB.
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 325.4 kB (332.2 before
    // this batch's Code tab splits): the one chat (src/app/chat-surface, packages/chat-ui's transcript over
    // react-virtuoso, 21 kB, the agent state, the approval card, the composer menu) that the Code tab and the Chat
    // tab's chats share, and 46 kB of Base UI parts. Budget = measured + ~3%.
    shared: 336,
    // Shared chunks no route loads, only the lazy chunks below them (check:size's `deferred`): the code editor's
    // CodeMirror core (@codemirror/state, view, language, …), which the editor and diff runtimes and every grammar
    // share (Wave 5: 198.0 kB on its own); with the other waves, parts only their views' lazy chunks share (the
    // finance kit's tables and meters, the developer views' scope and schema parts, ProseMirror's shared modules).
    // Measured 231.1 kB; nothing here loads until an editor or such a view mounts. Budget = measured + ~5%.
    deferred: 243,
    // Every stylesheet together (measured 36.9 kB): the same rules as before, now split per chunk so a page loads
    // only its components' CSS; small files compress less well than one (27.5 kB as one file).
    // Wave 6 adds 4.8 kB (measured 45.8 kB): the agents and tools library parts' stylesheets. Apps add the block
    // library, the builder, the item cards, the side panel, the share and version parts. The collaboration kit adds
    // its stylesheets (the board, cards, comments, members, invitations, the audit log and sharing); the media parts
    // (packages/ui/src/Media: voice mode, calls and image generation) theirs. Integrated and de-duplicated: measured 64.5 kB
    // (the waves' estimates summed to 68: one card, list, copy, share and meta stylesheet each instead of two to four).
    // With 6C, 6F, 6S, 6R and Wave 5 merged: measured 83.8 kB (+16.3): the coding library (editor chrome, trees,
    // part cards, the workspace layout: Wave 5 measured +6.7), the spreadsheet kit, the rich-text editor, the finance
    // kit and the developer-platform parts. Budget = measured + ~5%.
    // Wave 10 (help and personalisation) adds 4.3 kB (measured 71.8 kB): 1.7 kB the derived high-contrast set of each
    // selectable theme and 0.6 kB their preview scopes, which must be in the first stylesheet (theme-boot sets the
    // attributes before the first paint, so a lazy sheet would flash); the rest the Help and Personalize parts' own
    // stylesheets (the help panel, feedback and What's new load theirs lazily). Wave 10 slice D adds the moderation
    // and reach parts' stylesheets (blur cover, withheld notice, case age and context, the queue, the soft ask, the
    // notification matrix, the share picker): about 3.5 kB. Mascot phase 2 adds about 5.5 kB: fifteen scene
    // stylesheets of 0.35–0.9 kB, each loaded only when a stage shows that scene (lazy, so small files compress
    // less well), and 0.8 kB in the entry's CSS for the stage, the intro's take-off and the reveal. The mail kit (M2)
    // adds about 0.4 kB to shared parts (Tree counts and colour dots, Tab counts, invalid Chips, TagInput
    // suggestions, the mixed Checkbox, the Toast countdown); its own stylesheets load with Mail. Integrated (round 2,
    // with security, privacy, roles and invites, and export's print and dialog sheets too): measured 92.5 kB.
    // Rounds 1 and 2 combined: measured 109.1 kB (round 1 +16.3, round 2 +25 over 67.5).
    // Mail M3 adds 2.9 kB (measured 115.0 kB): the composer window, the connect parts, the text body and link preview,
    // and the Tabs and StateView `fill` rules. Budget = measured + ~3%.
    // The AI workbench adds 0.2 kB (measured 118.7 kB): WorkbenchNav and the workbench tab page's layout.
    css: 120,
    // Round 3 (perf recovery): the rows of tabs' views and dialogs that drew ActionBar cards were re-measured and
    // lowered (measured + ~10%): ActionBar's More menu (Base UI's menu, ~13.5 kB) now loads only for a bar with an
    // overflow, and a tab's catalog loads with the tab instead of the entry.
    // Lazy chunks: what opening one downloads (scripts/check-size.ts): its own chunk plus the shared chunks it loads
    // that are not loaded already (the entry's; for the canvas panel, the chat route's). Budgeting the whole load,
    // not the chunk alone, keeps a route's number still when code moves between its chunk and a shared one, which
    // is what removing a tab does: the UI it shared with a remaining route folds into that route's chunk (removing
    // the Lab moved 3.5 kB of widget and chart code into the dashboard's chunk; the dashboard's load stayed 6.3 kB,
    // then 6.0). It still grows with anything the route loads, its own code or a shared component it uses.
    // Re-measured when the rows became loads (own chunk → load, kB): calendar 10.2 → 47.9 (the schedule views and
    // the form kit), chat 89.8 → 142.7 (the chat kit, the assistant parts, messenger mode), canvas panel 3.2 → 7.4,
    // dashboard 0.8 → 6.3, directory 4.7 → 13.9, documents 3.6 → 19.3 (DocumentEditor), files 6.4 → 37.4 (upload,
    // folders, the Lightbox), lab 3.6 → 21.8, settings 0.2 → 0.2, settings dialog 3.3 → 15.5, workspace 1.1 → 3.6.
    // Apps (measured loads): the gallery 21.9 kB (AppTile, Menu, SegmentedControl); an app's page 43.4 kB and the
    // builder 55.3 kB (the block runtime with its forms, tables and charts, lazy behind the gallery; the builder adds
    // the outline, the properties and data panels and the JSON view); the chat's app panel 33.4 kB (the runtime).
    // Integrated: the gallery 28.7 kB (AppTile is an ItemCard: the card kit with its ActionBar, whose More menu is
    // the Base UI Menu the tile already used), the app panel 31.9, the builder 55.7.
    // Spreadsheets (Wave 6S) measured 48.1: the chart kit and Tile now also serve the sheet's charts, and the bundler
    // regroups the shared chunks this page loads with them. After the five-wave merge: 47.3 kB with every tab, 49.0
    // once a tab it shares chunks with is removed (dashboard, finance, agents, integrations: those chunks fold into
    // its load); budgeted so a removal fits without a budget edit (check:generators' size gate).
    // + Report for apps someone else made (moderation.report: the button and the lazy report flow): measured 48.3 kB.
    // Rounds 1 and 2 combined: measured 50.8 kB with every tab; a removal folds about 1.7 kB of shared chunks in (above).
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 63.8 kB; was counted in the page).
    // Rounds 1 and 2 combined: measured 58.5 kB (its shared chunks regrouped with round 1's kits); headroom for a removal.
    // + the 3D model block (Wave 6T): AppModelBlock, the block's registry entry and the model viewer's stage
    // placeholder (the viewer itself and the 3D engine stay lazy); measured 58.6 kB on its own branch.
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 71.6 kB; was counted in the page).
    // chat: 177.5 kB integrated (+20.5): the waves' in-chat parts — app cards and the app panel's trigger (Apps), Share
    // (Wave 7), image replies, voice mode and call buttons with the call controller (Wave 8), the plan gate and tour
    // anchors (Wave 9); their dialogs and overlays stay lazy.
    // Rounds 1 and 2 combined: measured 191.5 kB: round 1's agent part cards and round 2's in-chat parts (Report, Block and
    // Mute in the menus, the safety gate, Export…, the deep link's Copy link).
    // +0.1–0.2 kB: search-param updates go through src/app/url-search.ts (composes from the router's live location).
    // measured 196.2 kB.
    // Approvals (Wave 6Q): measured 199.0 kB: the research run's progress card and citation chips, the approval part's
    // door (ReplyApprovals stays lazy), and the shared approval kit's hoisted chunk counted in its load.
    'src/features/chat/route.tsx': 203,
    // The canvas panel: 11.5 kB with the rich-text editor (CAPABILITIES.chat.richCanvas): the editor's door
    // (RichTextEditor: a Suspense skeleton around its lazy chunk), the app's rich-text glue and the source view's
    // TextArea; the editor itself is its own lazy chunk (below). 7.4 kB with the switch off.
    // 13.5 kB: the rich editor's Markdown view is the library's CodeEditor shell (its engine is a lazy chunk).
    'src/features/chat/canvas/CanvasPanel.tsx': 14.5,
    // 33.8 kB with the 3D model block (Wave 6T, as the builder above).
    'src/features/chat/canvas/AppPanel.tsx': 35,
    // 7.8 kB with Spreadsheets (Wave 6S): the chart kit's shared chunk is regrouped now that the sheet's charts use it.
    // +0.1–0.2 kB: search-param updates go through src/app/url-search.ts (composes from the router's live location).
    // +0.1 kB: the workbench's shared app code (its chunks regroup without the Shared tab).
    // files: 44.1 kB integrated: Wave 9's storage limit (LimitNotice, the usage query) on uploads.
    // Round 3: measured 46.6 kB: its file rows' ActionBar menus come through MoreMenu (the stand-in and the loader,
    // ~0.2 kB), the Menu itself loads on demand; headroom for a removal folding a shared chunk in.
    // Overlay kit v2: measured 48.9 kB: the imperative-modal store (useConfirm, its delete confirmations) now loads with
    // the routes that ask instead of the entry (entry −1.0 kB of it); headroom as before.
    // measured 49.6 kB: the pages that set search params share src/app/url-search.ts (live-location updates).
    // lab: 24.4 kB with every tab; 25.5 kB once Images is removed (the media parts it shares with Images fold into its
    // load: a removal must fit without a budget edit, check:generators).
    // lab: 24.7 kB with Wave 10's privacy (its Platform view's analytics switch writes the consent record); Wave 7's
    // editors regrouped shared chunks around the new lazy chunks (ActionBar's centre alignment, the card kit); the
    // mail kit's Tabs draw an icon and a CountBadge per tab. Integrated (round 2): measured 25.0 kB.
    // Rounds 1 and 2 combined: measured 26.2 kB; removing Images folds about 1.1 kB in (above).
    // The AI workbench: measured 3.3 kB. The Lab only hosts now; each section is its module's own lazy chunk
    // (budgeted below), so the page's old views left this load. Headroom for a removal folding a shared chunk in.
    'src/features/lab/route.tsx': 6,
    // The Fleet tab (machines and the hub host's sandbox board, CC14/CC15): measured 32.0 kB as a load: the machine
    // cards and their rule dialog, the board's controls, schedule dialog, jobs and history, the Base UI parts they
    // use (Checkbox group, NumberField, the modal host) and the chart kit's scales for the usage bars. It had no row
    // and ran on lazyDefault (15 kB) since it landed. W3 round 4 (integrated with A2.40's table and detail layout):
    // measured 38.1 kB with cc52's operations panel (idle alarms, inversions, orphans) and each card's machine notes,
    // their history dialog and the slot holds (A3.25–A3.28). W4 gate: measured 42.5 kB with the swarm's machines and
    // terminals. Budget = measured + ~8%.
    // Accounts phase 5: measured 90.3 kB once a machine's People (its Assign to… picker) loaded with the page, for
    // everyone; 65.8 kB with it its own chunk (below), as against 63.6 kB before that section.
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 65.9 kB: the swarm's
    // machines and terminals, SSH machine details and key replacement, device parts and trees, notes. Budget = measured
    // + 10%.
    'src/features/fleet/route.tsx': 72.5,
    // A machine's People (accounts phase 5): an admin's alone, its own chunk, loaded when an admin opens a machine's
    // details (a holder's page never asks for it). Measured 25.5 kB: AddMembersDialog's MemberPicker (Combobox, TagInput
    // and the suggestion popup over Base UI's combobox), the holders' rows and this app's people. Budget = measured + ~10%.
    'src/features/fleet/machines/MachineHolders.tsx': 28,
    'src/features/settings/route.tsx': 1.5,
    // The settings dialog: 17.9 kB integrated (the Language, Plan and Organisation sections' entries).
    // Wave 10: 22.6 kB with the Accessibility section and the theme picker (TextSizeControl, ThemePicker and its
    // cards, AccessibilityOption over SegmentedControl and Switch); the privacy section entries and the About
    // section's legal links (LegalLinks) add about 1.5 kB. Integrated (round 2): measured 24.7 kB.
    'src/features/settings/SettingsDialog.tsx': 25.5,
    // The Code tab (Wave 5C, measured 117.8 kB as a load): the workspace glue, the coding library's chrome, trees and
    // part cards, the chat kit's frames and the markdown blocks for the agent's replies; the editor, diff and terminal
    // engines load on first mount (their rows below), the desktop local-mode backend on first use (2.9 kB).
    // Approvals (Wave 6Q): measured 149.7 kB (+19.7): PermissionPrompt is rebuilt on the approval card's parts
    // (useApproval, the card frame, header, actions and confirmation steps, the registry with its preview kinds), and
    // the Approvals panel tab decides through the same kit. Lazy preview kinds would trim it (docs/backlog.md).
    // W1/W2 (measured 172.5 kB at the W2 close): the crew cards (A2.31), the plan panel (A2.24), the lanes view
    // (A2.21), blame (A2.30), the Knowledge tab with the shared memory notes (A1b.12) and the phone layout (A2.38)
    // all loaded with the tab. The Knowledge, Lanes and Blame tabs, the memory notes and the phone layout are now
    // lazy chunks of their own (rows below take lazyDefault): measured 158.4 kB, what the always-there parts grew
    // (the crew cards, the plan panel, the agent's session tools). Headroom for a removal folding a shared chunk in.
    // W3 round 1 (measured 170.3 kB at the integ-w2 merge into integ-w3): the import page (A2d.1, CC23), the preview
    // and share panels (A2c, CC22) and the secrets and backups panels (A3.14, A4b.7, CC21) load with the tab. Making
    // them lazy chunks like Knowledge is owed by the W3 round-2 lanes that own them (cc45, cc46, cc47), which bring
    // this back down. W3 round 3: measured 175.7 kB (the Internet view's panel and phone opener, cc/egress).
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 300.9 kB (321.1 before
    // the import page, the Secrets, Backups and Previews panels and the Convert harness dialog became lazy chunks): the
    // one chat (transcript, composer, approvals, the agent state), the harness and account menus, Runs on, the session
    // tools. Budget = measured + ~3%.
    'src/features/code/route.tsx': 310,
    'src/app/code/local/local-workspace.ts': 4,
    // The Images tab (measured 18.6 kB alone: the prompt composer, generation cards, Tabs), its lazy Gallery view
    // (16.4 kB: media tiles, menus, the Lightbox) and the image editor that loads on first Edit. Integrated: 38.3 kB,
    // as the generation card is now the library ItemCard, whose ActionBar brings the Base UI Menu (13.5 kB with its
    // list navigation) the Gallery view used to load: the gallery view drops to 4.1 kB.
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 17.5 kB; was counted in the page).
    // On its line (measured 19.5 kB without the Agents tab, check:generators): its shared chunks regroup without it.
    // The collaboration tabs, as loads (measured 17.3 kB for the project list; 32.5 for one project: the KanbanBoard,
    // TaskCards, Tabs, the list's DataTable and the activity feed; 33.5 for the task sheet, loaded on opening a task:
    // DetailPanel, the form kit (Combobox, DatePicker), comments with files and the agent run card; 39.6 for the
    // admin console's first section: Tabs, FilterBar and MemberTable over DataTable, the other sections lazy).
    // Integrated: the project list 33.8 kB (ProjectCard is an ItemCard, so the list loads the card kit and, through
    // the ActionBar's More menu, the Base UI Menu (13.5 kB with its list navigation) the project page used to bring:
    // the page and the task sheet drop to 22.2 and 31.5), the admin console 39.2.
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 33.5 kB; was counted in the page).
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 34.5 kB; was counted in the page).
    // 41.8 kB: FilterBar's segmented kind and count line (SegmentedControl) from the 6C merge.
    // Rounds 1 and 2 combined: measured 44.1 kB (FilterBar from 6C, the Moderation and Roles sections' tabs from round 2).
    // Overlay kit v2: +0.1–0.3 kB, the modal queue's store and host (useConfirm), measured 46.8 kB.
    // The AI workbench: +0.1 kB (measured 48.1 kB): the admin console hosts modules placed 'admin', behind lab.access.
    'src/features/admin/route.tsx': 49,
    // Finance (Wave 6F), as loads: the tab 9.1 kB (Tabs and the view registry), its views loaded per tab — the
    // overview 18.9 (DashboardGrid, Stat, the charts), transactions 23.3 (FilterBar, DataTable, the paging footer),
    // accounts 26.4 and goals 26.0 (ItemCard with its ActionBar's Base UI Menu), budgets 7.7, recurring 12.9 —
    // and on demand the transaction sheet 34.6 (DetailPanel, SplitEditor, FileDropzone and the form kit) and the
    // import dialog 19.0 (FormDialog, ColumnMapper, the parsers).
    // +0.1–0.2 kB: search-param updates go through src/app/url-search.ts (composes from the router's live location).
    // The goal dialog sits on the lazy default (15) with every tab, and reaches 15.0 kB once Integrations is removed
    // (the form kit it shares with the directory's dialogs folds into its load): its own line, so a removal fits.
    // A project's "Add members" (measured 22.1 kB, loaded when opened): AddMembersDialog = Dialog, SegmentedControl,
    // MemberPicker (the async Combobox) and InviteForm (TagInput, the form kit).
    // Admin › Roles with the role editor (measured 17.5 kB, loaded when opened): the PermissionMatrix with its labels,
    // MemberTable for who has a role, and FieldsDialog's form kit for New role / Duplicate / Rename.
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 19.7 kB; was counted in the page).
    'src/features/admin/RolesSection.tsx': 22,
    // Settings › Send to my app (src/app/app-link): W4 added Stage in AutoHUB (P.12) and the handed-off work's status
    // (cc370), so it measured 15.3 kB with a tab removed (the lazy default is 15). W4 gate: budget = measured + 10%.
    // Accounts phase 4b: a card per hub and "Pair another" took it to 18.2 kB; its four dialogs (the job picker, Publish,
    // Stage, Send a file) now load when opened, each its own chunk: measured 15.7 kB; 16.1 kB with the walk's polish (the
    // cards' icon-led facts, the time ago, "Applying…").
    'src/app/app-link/AppLinkSection.tsx': 17,
    // Settings › AI memory (src/app/memory, was Admin › Memory until L.11): it no longer shares the admin console's
    // chunks, so its load counts its own list, filters and review queue with the settings parts they use. W4 gate:
    // measured 25.1 kB. Budget = measured + ~8%.
    'src/app/memory/MemorySection.tsx': 27.5,
    // Settings › Organization (accounts phase 2f): measured 37.1 kB on its first build, its load being the Work kit's
    // MemberTable (DataTable, a role Select per row), AddMembersDialog and MemberPicker, what the admin console's members
    // page carried (src/features/admin/route.tsx: 49). It loads only when an owner or admin opens that section.
    'src/app/accounts/OrganizationSection.tsx': 41,
    // The invitation link's landing (measured 27.1 kB, loaded only when a `?invite=` link arrives): InviteStatusScreen
    // and InviteCard over the card kit (ItemCard, ActionBar, MetaLine), the Illustration, and sign-out for switching.
    'src/app/orgs/InviteLanding.tsx': 15,
    // The shell essentials' lazy chunks, as loads (measured 0.5, 4.1, 12.1, 11.8, 5.1, 5.2, 11.2 kB for the auth
    // pages, which share the form kit; 21.0 kB for the palette dialog with CommandPalette; 1.6 and 0.5 kB), and the
    // small modules loaded after the first paint (Web Vitals observers 1.1, the emoji names 2.2, the offline shell's
    // registration 0.6 kB).
    'src/app/shell/auth/AuthLayout.tsx': 1.5,
    'src/app/shell/auth/ForgotPasswordPage.tsx': 5.5,
    'src/app/shell/auth/OnboardingPage.tsx': 13.5,
    'src/app/shell/auth/ResetPasswordPage.tsx': 13.5,
    // Sign-in grew to 6.9 kB with account security: the passkey button and its ceremony, the CAPTCHA hook (the second
    // step is its own chunk).
    'src/app/shell/auth/SignInPage.tsx': 8,
    // Sign-up: 10.4 kB with Wave 10's legal agreement (TermsAgreementField: the Checkbox and the documents' links).
    'src/app/shell/auth/SignUpPage.tsx': 11.5,
    'src/app/shell/auth/VerifyEmailPage.tsx': 12.5,
    // 25.7 kB with plugin commands (the extension registry's hook and the installed plugins' query).
    'src/app/shell/command-palette/CommandPaletteDialog.tsx': 28.5,
    'src/app/shell/command-palette/ShortcutsHelpDialog.tsx': 3,
    'src/app/shell/notifications/SystemNotificationsSection.tsx': 2,
    'src/app/metrics/web-vitals.ts': 2.5,
    'src/copy/en/emoji.ts': 3.5,
    'src/platform/service-worker/register.ts': 2,
    // Settings sections from Waves 7 and 9, lazy, as loads (measured 18.3, 18.2 and 24.3 kB: billing and the plan
    // with their cards, the plans dialog with PricingTable; 24.7 kB for Organisation: InviteList and the
    // FieldsDialog's form kit), and the German catalog (15.4 kB, partial; the full translation adds about a third).
    'src/app/billing/BillingSection.tsx': 8.5,
    'src/app/billing/PlanSection.tsx': 8.5,
    'src/app/billing/PlansDialog.tsx': 14.5,
    'src/app/orgs/OrgsSection.tsx': 13.5,
    // Account security's sections, lazy, as loads (measured 21.4 kB for two-factor: SecurityMethodRow, the recovery
    // codes and their dialog; 25.8 kB for passkeys: PasskeyList with its ActionBar menus and the rename FieldsDialog's
    // form kit; 19.8 kB for the devices: SessionList; 7.1 kB for the sign-ins), and the re-authentication dialog
    // loaded on first ask (14.5 kB: FormDialog, SegmentedControl, PasswordField, OtpField). The set-up dialog with the
    // QR encoder (12.8 kB) and the sign-in's second step (10.7 kB) fit the lazy default.
    // Overlay kit v2: +0.1–0.3 kB, the modal queue's store and host (useConfirm), measured 12.1 kB.
    'src/app/security/TwoFactorSection.tsx': 13,
    'src/app/security/PasskeysSection.tsx': 17.5,
    // Overlay kit v2: +0.1–0.3 kB, the modal queue's store and host (useConfirm), measured 10.5 kB.
    'src/app/security/SessionsSection.tsx': 11.5,
    'src/app/security/ReauthPrompt.tsx': 16.5,
    'src/copy/de/index.ts': 18,
    // Complete Spanish and Portuguese catalogs (W1: every key of every shipped tab, the ui kit's strings included),
    // one chunk each, loaded only when that language is chosen; English loads per tab instead. Measured 64.4 kB and
    // 63.8 kB. Splitting them per tab like English is the way to bring these back down.
    // W2 close + W3 round 1 (the knowledge, crew, import, preview, secrets, backups and missing-tools strings):
    // measured 73.9 kB and 73.3 kB at the integ-w2 merge into integ-w3; W3 round 2's MCP connections (cc41) and
    // incidents (cc38, ~55 keys each): measured 76.0 kB and 75.4 kB at the cc38 merge; round 2 batch 1 (task review
    // and timeline cc32, runs cc39, the import report cc34, safety_blocked cc40): measured 79.9 kB and 79.3 kB; round 2
    // batch 2 (workflows cc44, automations cc28, done and documents cc30, attention and the brief cc29): 83.3 and 82.6 kB;
    // batch 3 (fleet policy cc37, Claude Code accounts cc42, extensions cc45, together, forks and starters cc46): 87.7
    // and 87.0 kB. Round 3 (the ladder and routing mode, cc/ladder; the network page, cc/lan; egress, cc/egress):
    // 92.0 and 91.2 kB. Round 4 batch 2 (fleet notes, alarms and holds cc52; canaries cc54; hand-backs and the inbox
    // ask cc57): 94.5 and 93.7 kB. Round 4 batch 4 (network modes and test matrices, cc61): 98.1 and 97.3 kB. Round 5
    // batch 2 (evaluations and learned routing, cc81): 98.9 and 98.1 kB. Round 4 batch 3 (project folders cc72,
    // co-editing cc75, forks and starters cc78, merge checks cc71, the A2.40 finish cc74): 101.9 and 101.0 kB. The
    // server ship of 2026-11-19 (cc/s3: SSH machines, the desktop app on a server, the network password's source,
    // brand B's words): 106.2 and 105.4 kB in the generators' build, 106.1 and 105.3 kB in the app's; with the Claude
    // Code transfer, 107.4 and 106.6 kB.
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 156.1 and 155.0 kB:
    // every key since 2026-11-19 (the one chat, harnesses and account picks, local mode, the app link, databases, …).
    // Already loaded only when that language is chosen (src/copy/catalogs.ts); splitting per tab like English needs
    // each tab's manifest strings split out in every language: not an easy win. Budget = measured + ~3%.
    'src/copy/es/index.ts': 161,
    // 2026-12-15 bug pass (bundle-budgets-over; owner): see es above.
    'src/copy/pt/index.ts': 160,
    // The Code tab's English words (loaded with the tab): measured 15.6 kB at round 2 batch 3, over the lazy default with
    // the Extensions (cc45) and Together, Forks and Starters (cc46) panels' copy.
    // Round 3: 17.2 kB with the Internet view's copy (cc/egress). Round 4 batch 3: 19.3 kB with the Data trail (cc59),
    // the choice_pick card and import progress (cc55) and the workflow library and harnesses (cc62). Round 5 batch 1:
    // 20.7 kB with the tests-first approval card (cc79). W4 gate: 22.4 kB with the schedules, shadow, dependency watch,
    // best-of-n and runs-on words. The server ship of 2026-11-19: 24.4 kB with the Claude Code transfer (the Import
    // choice, the project's Claude Code panel, Continue from Claude Code).
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 39.8 kB: the Code tab's
    // words for the one chat, harnesses, imports, members, acceptance, reviews and the rest since the 2026-11-19 ship.
    // Budget = measured + 10%.
    'src/copy/en/code.ts': 44,
    // AI accounts (A1c): the accounts list with each account's usage line and the pool editor (Combobox, Select), in
    // Admin › AI accounts (with the report) and Settings › My AI accounts. The add / replace dialog and its form kit
    // load when it opens. Measured 33.5 kB and 33.0 kB.
    'src/app/ai-accounts/OrgAccountsView.tsx': 37,
    // Spending (2026-11-25, src/app/spend): the report's totals, five charts (stacked bars or an area over time, a
    // donut, ranked bars) with their sortable tables (DataTable), the date range picker, the calls table and the limit
    // editor (FormDialog, NumberField, Select, SegmentedControl, Switch), loaded with its tab. Measured 45.5 kB (its own
    // chunk 8.5 kB; the rest are library chunks other routes share). Budget = measured + ~8%.
    'src/app/spend/SpendPanel.tsx': 49,
    'src/app/ai-accounts/MySection.tsx': 36.5,
    // The third-party notices (licenses/THIRD-PARTY-NOTICES.txt as a string, Settings › About › Open-source
    // licences): every shipped npm package's and Rust crate's licence and copyright text, which their licences
    // require us to ship. Loaded only when that dialog opens: never in the entry graph or the offline shell's
    // precache. It grows with the dependency tree, not with app code (measured 64.8 kB, 493 kB raw); the headroom is
    // for the coding workspace's packages and crates (CodeMirror, xterm.js, portable-pty) and their notices.
    // 80.1 kB with 3D (Wave 6T: three, @react-three/fiber and their dependencies' notices, 617 kB raw); headroom for
    // the next few packages. Only what the app bundles: the reference backend's packages have their own notices
    // (docs/licensing.md), so they never count here.
    'licenses/THIRD-PARTY-NOTICES.txt?raw': 86,
    // Workers: one self-contained file each (82.3 and 202.1 kB). api grew from 58.2 kB with the composed API
    // layer's groundwork: the realtime WebSocket transport, session tokens, chunked uploads, and the schemas and
    // mock behaviour of notifications, auth and the messenger fields; 76.1 kB with the mock directory (31 people)
    // and the mock drive of Files, with their schemas; 81.8 kB with the chat power features (their schemas, the mock's
    // branch table and reasoning script, the authored demo threads); 90.1 kB with messenger mode (its schemas, the mock's
    // messenger conversations and their simulation of other people, generated voice clips).
    // Wave 6 adds 14.3 kB (measured 104.4 kB): the agents API's 43 endpoints (zod schemas), its mock data and the
    // mock's simulated background work (runs, indexing, connector sign-in). Apps hosting adds the app document's
    // validator, expression parser and tool schemas that both the mock and the HTTP schema check documents with, the
    // mock's apps, versions, records, quotas and the assistant's app replies. The collaboration contracts
    // (organisations, the admin console, sharing, projects and delegation) add their schemas and the mock's
    // organisations, projects, tasks and agent simulation. Voice, calls and image generation add their schemas, the
    // voice and call simulations, the picture painter and PNG encoder. Integrated: measured 150.3 kB.
    // Finance (Wave 6F) adds 1.7 kB (measured 159.7 kB): its 21 endpoints' schemas and the mock's seed generator,
    // sums and recurring detection.
    // With 6C, 6S and Wave 5 merged: measured 223.7 kB (+64). Wave 5A's coding workspace (its schemas and agent
    // parts, shipped in every build since HttpBackend validates them, and the mock sandbox: the in-memory tool host,
    // the sample project, the mock agent; +41.6 kB on its own), 6C's developers and integrations schemas, the plugin
    // manifest validator and event catalog (+10), 6S's sheet schemas, sample sheets and formula engine parts (+5.8).
    // Budget = measured + ~5%.
    // voice and call simulations, the picture painter and PNG encoder. Integrated: measured 150.3 kB. Account security
    // adds its schemas (WebAuthn JSON, sessions, history), the mock's security store and RFC 6238 TOTP: 158.4 kB.
    // Mail (Wave 6M, M1) adds 23.5 kB: its 63 endpoints' zod schemas, the shared search grammar, and the mock's mail
    // world (three accounts, generated and hand-written threads, search, rules, undo and the send queue).
    // Integrated with round 2's privacy, moderation, reach, help, display preferences and roles schemas and mocks:
    // measured 205.1 kB (each slice had raised this line on its own; this is the one measurement of all of them).
    // Rounds 1 and 2 combined: measured 278.5 kB (round 1 223.7, round 2 205.1 apart; every feature's mock loads up front, so
    // the sum lands here). On-demand mocks per feature are the way back down (the perf slice).
    // Round 3 (perf): measured 80.2 kB (from 278.5): a mock build carries no HttpBackend, zod or schemas, and starts with
    // the boot path's fragments only (the shell and the chat, src/api/worker/mock/fragments.ts); every other feature's
    // mock and data are `worker:api:lazy`, loaded on its first request. Budget = measured + ~8%.
    // W3 round 4 batch 2: measured 87.1 kB (the mock's shared core: the fleet and approvals fragments' new endpoints).
    'worker:api': 90,
    // Every on-demand fragment of api.worker together (measured 156.5 kB; one feature loads only its own chunks, a few kB
    // to Mail's 30): never on the boot path. Budget = measured + 10%. W2 close: measured 171.6 kB with the Code tab's
    // new endpoints (lanes, blame, knowledge, the crew and session tools); the old 172 left no room for a generated
    // tab's fragment (check:generators' demo feature: 172.2 kB). W3 round 2 batch 2 (the workflows, automations, done
    // definitions, project documents and attention fragments with their mock data): measured 197.2 kB. Round 2 batch 4
    // (the supervisor and spend tripwire, cc31, and SSH targets, cc47, fragments and mock data): measured 205.1 kB.
    // Round 4 batch 3 (the room, cc56; the data trail, cc59; the workflow library and harnesses, cc62): 216.3 kB with
    // check:generators' demo tab. Round 4 batch 3 (the project folders, co-editing, presence, starters and merge-checks
    // fragments, forks in the runs mock; cc72, cc75, cc78, cc71): 229.5 kB.
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 285.0 kB (+52 since the
    // record): new mock fragments and data (machines, the code workspace, chat harnesses, spend, the app link) and the
    // agent runtime's working policy; never on the boot path. Budget = measured + ~3% (the growth guard re-recorded).
    'worker:api:lazy': 294,
    // markdown grew from 122.5 to 202.2 kB with TeX math (CAPABILITIES.chat.math): KaTeX ships inside the single-file
    // worker (no worker-side chunk loading, see vite.config.ts). The switch folds at build time (vite.config.ts), so
    // an app with math off ships the 123 kB worker without KaTeX.
    'worker:markdown': 223,
    'worker:import': 3.5, // 2.7 kB: export parsers + RPC ('src/features/agents/import/import.worker.ts')
    // The Agents tab's views, each its own lazy chunk (measured 19.9–22.6 kB: the cards, menus and lists of the
    // agents library parts), and its heavier dialogs (the assistant form with two Comboboxes 23.1, the import flow
    // with its DataTable 15.7). The Lab's Compare view (measured 22.4 kB: its form and comparison columns).
    'src/features/agents/views/RunsView.tsx': 13.5,
    // Overlay kit v2: +0.1–0.3 kB, the modal queue's store and host (useConfirm), measured 12.7 kB.
    'src/features/agents/views/AssistantsView.tsx': 13.5,
    'src/features/agents/views/SpacesView.tsx': 13,
    'src/features/agents/views/KnowledgeView.tsx': 13,
    // Overlay kit v2: +0.1–0.3 kB, the modal queue's store and host (useConfirm), measured 12.0 kB.
    'src/features/agents/views/PromptsView.tsx': 13,
    // Overlay kit v2: +0.1–0.3 kB, the modal queue's store and host (useConfirm), measured 10.2 kB. A1b.12 (CC6):
    // +1.5 kB for the lazy boundary (Suspense, Spinner) in front of the shared notes list, measured 11.7 kB.
    'src/features/agents/views/MemoryView.tsx': 13,
    // A1b.12 (CC6): the shared memory notes list (src/app/memory), its own lazy chunk under My memories (measured
    // 26.5 kB: the Notes / Waiting for review / Replaced tabs, the edit form, the per-note history dialog and the
    // filter bar of the app's memories). Settings › AI memory loads it too, inside its own section chunk (A1b.12, cc422).
    // cc/night: measured 31.5 kB. Settings › What the AI remembers about you now opens this list too (it replaced the
    // legacy MemoryManager), and that section loads less before it than My memories did, so the list counts the
    // action bar, rows and dialog host itself (+1.6 kB); its own growth is +0.3 kB (Add a note, search in every mode).
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 33.1 kB. Budget =
    // measured + 10%.
    'src/app/memory/MemoryNotes.tsx': 36.5,
    'src/features/agents/views/ConnectorsView.tsx': 12,
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 27.0 kB; was counted in the page).
    'src/features/agents/views/AssistantDialog.tsx': 30,
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 18.7 kB; was counted in the page).
    // Overlay kit v2: +0.1–0.3 kB, the modal queue's store and host (useConfirm), measured 20.6 kB.
    // The AI workbench: the Agents page no longer loads the Knowledge view's parts, so the sheet counts them (22.3 kB).
    'src/features/agents/views/KnowledgeSheet.tsx': 24,
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 20.4 kB; was counted in the page).
    // The AI workbench: the page around it (Spaces on the Agents page) loads less, so the sheet counts more (24.0 kB).
    'src/features/agents/views/SpaceSheet.tsx': 26,
    // The AI workbench: opened from the Connectors module in the Lab, whose host loads less than the Agents page did,
    // so the sheet counts the parts it shares with it (measured 15.3 kB).
    'src/features/agents/views/ConnectorSheet.tsx': 17,
    // Settings › What the AI remembers about you: the memory switch and MemoryManager (MemoryList, its edit dialog,
    // export, forget everything): measured 15.4 kB.
    'src/features/agents/settings/MemorySection.tsx': 17,
    'src/features/agents/import/ImportDialog.tsx': 17.5,
    // The AI workbench: the Compare module is its own section now, and the form kit the Lab page used to load for all
    // its views (TextArea, Checkbox, ActionBar, ErrorSummary) counts here: measured 14.2 kB.
    'src/features/lab/CompareView.tsx': 16,
    // Lab › Models with the routing ladder editor (A2.39, cc/ladder): the one-column KanbanBoard, the entry dialog
    // (segmented effort, tags) and the routing mode's radios, measured 43.1 kB with the 42 chunks it loads (was under
    // the lazy default). Making the ladder section its own lazy chunk would bring it back (Intake).
    'src/features/lab/models/ModelsView.tsx': 47.5,
    // Traces (the old Investigate view), a module's own chunk: its chart and the snapshot panel the Lab page used to
    // load for every view: measured 16.6 kB.
    'src/features/lab/InvestigateView.tsx': 18.5,
    // Send feedback (measured 35.7 kB, lazy, loaded only when the form opens): the form kit (RadioGroup, TextArea,
    // Switch, Form with its ErrorSummary), the screenshot uploader (FileDropzone, FileStatusList with its Menu) and
    // DiagnosticsPreview (DescriptionList, Disclosure, ScrollArea).
    'src/app/help/FeedbackDialog.tsx': 39.5,
    // Privacy (Wave 10), lazy: the consent banner and choices dialog (measured 21.6 kB: Dialog, the Switch rows,
    // ActionBar), loaded on a first visit or from "Privacy choices"; Settings › Delete account (22.1 kB: the form
    // kit, PasswordField, the checklist and blocker callout) and Settings › Your data (18.1 kB: the export rows).
    'src/app/privacy/consent/ConsentUi.tsx': 9,
    'src/app/privacy/deletion/DeleteAccountSection.tsx': 14.5,
    'src/app/privacy/export/DataExportSection.tsx': 8.5,
    // Trust and safety's lazy sections (measured 17.6 and 16.0 kB): Settings › Blocked people (RowList, ListRow,
    // Avatar and ActionBar with their styles) and Admin › Moderation (the queue's DataTable and FilterBar, the case's
    // DetailPanel, CommentThread and ActivityFeed, the action dialog).
    'src/app/moderation/BlockedPeopleSection.tsx': 8,
    // Round 3 (perf): its page no longer loads the Base UI Menu for its cards (ActionBar's More menu is on demand), so
    // this view, which shows a Menu itself, now counts it in its own load (measured 18.5 kB; was counted in the page).
    'src/features/admin/ModerationSection.tsx': 20.5,
    // The report dialog, loaded the first time someone reports (measured 30.2 kB alone: the Dialog, Form, RadioGroup,
    // TextArea, Checkbox and their styles; a page that already shows a dialog loads far less of it).
    'src/app/moderation/ReportFlow.tsx': 21,
    // The coding agent's part cards in a chat reply (Wave 5B, measured 13.4 kB: the cards, DiffHunks, OutputLog,
    // TestResults with VirtualTree, PermissionModeBadge): their own chunk, loaded the first time a reply carries agent
    // parts, so a plain chat never downloads them (the chat route stayed at 151.8 kB).
    // Approvals (Wave 6Q): measured 32.7 kB: the permission card is the approval card now (its parts, useApproval,
    // the presets and preview kinds), loaded with the other agent cards.
    // cc/night: measured 35.6 kB, no change of its own: with voice, calls and the assistant picker switched off the
    // chat route loads 19 kB less (174.0 → 155.0 kB), so the Base UI pieces, RadioGroup and SuggestionPopup it used to
    // preload are counted here now.
    'src/features/chat/timeline/ReplyAgentParts.tsx': 37.5,
    // Approvals (Wave 6Q), as loads: an `approval_request` part in a reply (measured 26.7 kB: ActionApprovalCard, the
    // plan card, the edit form's widgets and the preview kinds), the Approvals tab (55.9 kB: the queue rows, filters,
    // batch bar, the detail's card and history) and Settings › Approvals (28.7 kB: the trust policy and routing
    // editors over the form kit). Budget = measured + ~5%.
    // cc/night: measured 28.6 kB, as ReplyAgentParts: the lighter chat route no longer preloads what it counts.
    'src/features/chat/timeline/ReplyApprovals.tsx': 30,
    'src/features/approvals/route.tsx': 59,
    // Attention (W3 cc29), a load: the inbox with its filters and rows, the in-place question batch card and the
    // morning brief view with its settings; measured 29.2 kB at the batch merge. Budget = measured + ~10%.
    'src/features/attention/route.tsx': 32.5,
    'src/features/approvals/settings/ApprovalsSection.tsx': 30.5,
    // The coding workspace's engines (Wave 5B), each loaded when its component first mounts (useLazyModule), measured on
    // the web build now that the Code tab (Wave 5C) ships them. Each is a whole load, the CodeMirror core counted in each:
    //  - the editor (134.1 kB): @codemirror/view, state, language, commands, search, autocomplete, lint, the brand
    //    theme and the runtime; the diff view (124.8 kB): the same core plus @codemirror/merge (they share it: one
    //    download when both open); the terminal (86.2 kB): xterm.js 6 (DOM renderer), the fit and web-links addons
    //    and xterm's stylesheet;
    //  - one grammar per language, loaded the first time an editor shows it: its @lezer parser and @codemirror/lang-*
    //    support. Re-measured in 5C: check:size counts a grammar's load conservatively, WITH the 97.9 kB CodeMirror
    //    core its parser imports (the grammar's import() sits in the route chunk, which does not load the core); in
    //    practice the editor runtime asks for a grammar after it has loaded that core, so the real download is the
    //    grammar's own chunks, 10–94 kB (TS/TSX/JS/JSX 152.3 → 54.4 kB; Markdown pulls the HTML, CSS and JS grammars
    //    for its fenced code; JSON is the smallest). Budgets = measured load + 10%.
    'packages/ui/src/Code/CodeEditor/runtime.ts': 147.5,
    'packages/ui/src/Code/DiffView/runtime.ts': 137.5,
    'packages/ui/src/Code/Terminal/runtime.ts': 95,
    'packages/ui/src/Code/languages/typescript.ts': 168,
    'packages/ui/src/Code/languages/tsx.ts': 168,
    'packages/ui/src/Code/languages/javascript.ts': 168,
    'packages/ui/src/Code/languages/jsx.ts': 168,
    'packages/ui/src/Code/languages/json.ts': 119,
    'packages/ui/src/Code/languages/css.ts': 131.5,
    'packages/ui/src/Code/languages/html.ts': 194.5,
    'packages/ui/src/Code/languages/markdown.ts': 210.5,
    'packages/ui/src/Code/languages/python.ts': 152,
    'packages/ui/src/Code/languages/rust.ts': 151,
    'packages/ui/src/Code/languages/go.ts': 145,
    // Editing a shared file with other people (A4g.10): the Edit together dialog, a lazy chunk opened from the Shared files
    // panel. Its own code is small (the dialog, the api adapter and the collab binding); the rest is the CodeMirror core
    // (@codemirror/state and view) the binding imports, which the editor's own runtime then shares: one download. 82.8 kB.
    'src/features/code/views/co-edit/CoEditPane.tsx': 91.5,
    // The rich-text editor (packages/ui/src/RichText, Wave 6R), one lazy chunk loaded the first time an editor opens (Documents,
    // the canvas, the rich composer): measured 162.9 kB load, 149.5 kB of it the chunk. Most of it is the editing
    // engine itself — ProseMirror's view, model, transform and state (about 190 kB minified), Tiptap's core (82 kB),
    // tables (prosemirror-tables), lists, links (linkifyjs for autolinks), suggestions — then the editor's parts and
    // its markdown and HTML serialisers (in this chunk, not the pages'). Loading tables on demand would save about
    // 13 kB gzip (docs/backlog.md › Rich text).
    'packages/ui/src/RichText/RichTextEditor/RichTextEditorView.tsx': 179.5,
    // Export (CAPABILITIES.export), loaded when a dialog opens or the print view is visited, as loads: the export
    // dialogs (measured 19.4 kB: FormDialog, RadioGroup and Checkbox with their Base UI parts, the file writers and
    // the token stylesheet) and the print view (5.1 kB: the print parts; the markdown blocks are the chat's).
    // Citations (Wave 6Q): footnotes and a source list in every export writer and the print view: measured 23.3 and
    // 7.3 kB.
    'src/app/export/ExportDialogs.tsx': 24.5,
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 7.6 kB. Budget =
    // measured + 10%.
    'src/app/export/PrintView.tsx': 8.5,
    // The 3D chunk (packages/ui/src/ThreeD/runtime.ts, Wave 6T: CAPABILITIES.threeD), loaded the first time a 3D view mounts
    // (a model's preview in Files, an app's model block): three.js whole (@react-three/fiber registers the entire
    // THREE namespace as JSX elements, so it cannot be tree-shaken), the fiber reconciler, OrbitControls,
    // GLTFLoader, RoomEnvironment and the views: measured 268.3 kB (its own chunk 240.7 kB). Budget = measured + 10%.
    // The Code tab's viewers (cc/code-media-viewer): the OBJ, STL and PLY loaders, the DDS, TGA, HDR and EXR texture
    // loaders and TextureViewerView join the chunk (measured 287.3 kB, from 265.5): they load only when such a file opens.
    'packages/ui/src/ThreeD/runtime.ts': 316,
    // The model viewer's door (Wave 6T: the toolbar, stats and notices around the lazy engine; Files' preview and
    // the apps' model block load it). 7.8 kB with every tab, 19.7 kB once Documents is removed: the library parts it
    // shares with the documents pages, in their chunks until then, fold into its own load (check:generators).
    // The Code tab's FileViewer (cc/code-media-viewer) shares Button, EmptyState and SegmentedControl with the 3D chunk,
    // so the bundler now puts them in one shared library chunk that the door's load lists: measured 82.6 kB (the door
    // itself is 1.5 kB; the Code tab has that chunk already when a file opens).
    'packages/ui/src/ThreeD/ModelViewer/ModelViewerDoor.tsx': 91,
    // Spreadsheets (CAPABILITIES.documents.spreadsheets, Wave 6S), as loads: the sheet page (measured 59.8 kB: the
    // packages/ui/src/Spreadsheet kit, the formula engine src/lib/sheets with its function registry, the sheet model, the
    // chart kit), lazy behind the Documents route so a markdown document never loads it; the import dialog (2.4 kB) and
    // the xlsx client (0.5 kB), loaded on Import / Download. The xlsx worker (measured 86.5 kB) is SheetJS CE's mini
    // build (XLSX and CSV only) with the conversion code, spawned only while a file is read or written.
    // 68.3 kB after the merges (+2.3): the shared parts it loads grew with the other waves (Toolbar, the form kit).
    'worker:xlsx': 95.5,
    // The Developers and Integrations tabs' heavier views (measured: webhooks 23.4, OAuth apps 22.4, the directory
    // 27.0, plugins 29.6 kB: their cards, dialogs' form kit and the consent parts), and the API reference's OpenAPI
    // document (21.0 kB, its own chunk, loaded only by the reference view).
    'src/features/developers/views/WebhooksView.tsx': 14,
    'src/features/developers/views/OAuthAppsView.tsx': 13.5,
    // Settings › Claude Code connections (W3 cc41), each a load: the section (measured 15.4 kB: the connection rows,
    // the scope switches behind the reauth gate, the organisation's forbid switch) and the add dialog (15.7 kB: the
    // organisation and project pickers, the token and `claude mcp add` command shown once). Budget = measured + ~10%.
    'src/features/developers/connections/ConnectionsSection.tsx': 17,
    'src/features/developers/connections/AddConnectionDialog.tsx': 17.5,
    // Settings › Governance (W3 cc40; src/app/governance, was the admin console's until L.11), a load: the section with
    // its Compute, Safety, Costs and Tiers panels, the month picker and the quota and policy dialogs, now with the
    // settings parts it no longer shares with the console. W4 gate: measured 24.8 kB. Budget = measured + ~8%.
    // 2026-12-15 bug pass (bundle-budgets-over; owner): measured 31.7 kB: the web
    // search, safety and costs panels over the Base UI form kit. Budget = measured + 10%.
    'src/app/governance/GovernanceSection.tsx': 35,
    // 34.3 kB on the canonical FilterBar (spec-driven: TextField, Select, SegmentedControl, DateRangePicker's
    // switch) and ItemCard instead of 6C's own lighter copies.
    'src/features/integrations/views/DirectoryView.tsx': 24.5,
    'src/features/integrations/views/PluginsView.tsx': 21,
    // 29.9 kB with the Code, Finance and Spreadsheet endpoints in the document (the API reference's own chunk).
    // Rounds 1 and 2 combined: measured 42.7 kB gzip: both rounds' endpoints (round 2 alone added privacy, moderation, reach,
    // help, display preferences, security and Mail's 63).
    // + the approvals API's 17 endpoints and its trust policy and routing schemas (Wave 6Q): measured 46.8 kB.
    // + the agent runtime's six part kinds, three actions and the `auto` mode (W2 CC8), and the four
    // code.terminal.* realtime events (CFIN-A1): measured 48.9 kB. The W2 close batch (rewind, the starting context,
    // client-hosted tool results, the crew's subagent endpoints, `effort`, the plan and knowledge endpoints): 52.8 kB.
    // + W3: cc27's round-2 contracts and cc41's six MCP connection endpoints: measured 59.2 kB. Round 2 batch 2
    // (workflows, automations, done definitions, project documents, the attention inbox and brief): 66.8 kB.
    // Round 4 batch 1 (cc51's progress board: getCodeProgress, answerCodeProgressQuestion): measured 72.5 kB.
    // Round 4 batch 4 (cc61's five test-matrix endpoints and a run's network mode): measured 78.6 kB. Round 5 batch 2
    // (cc81's four evaluation endpoints): measured 79.4 kB. Round 4 batch 3 (cc72's four project folder endpoints,
    // cc75's two co-editing reads, cc78's presence, starters and session forks, cc71's getMergeChecks): 83.3 kB.
    'docs/openapi.json': 86,
    // Mail M3, measured with every tab (loads, not chunks): the route 134.8 kB (the mail kit's list, reading pane,
    // composer and pickers, the sandboxed HTML frame, the split pane, the search field and grammar, the mail glue);
    // its settings sections 28.1 (accounts: the connect flow and IMAP form), 41.2 (rules: the rule editor, rows and
    // dialog) and 21.8 kB (signatures: the snippet editor). Templates and preferences fit the default. Each budget is
    // measured + ~6%, room for a removed tab folding its shared chunks in.
    // Overlay kit v2: templates leave the lazy default (15), +0.3 kB for the modal queue's store and host (useConfirm),
    // measured 15.3 kB.
    // 2026-12-15 bug pass (bundle-budgets-over; owner): rows that ran on lazyDefault (15
    // kB). Each is already its own lazy chunk; budget = measured + 10% (at least 1 kB), rounded up to half a kB, unless
    // said.
    // The Chat tab's chats open with the Code tab's chat page (one-chat 15a/15c): the transcript over react-virtuoso,
    // the composer, approvals and the agent state, loaded with the first chat. Measured 238.6 kB (244.9 before this
    // batch's splits); budget = measured + ~3%.
    'src/features/code/views/chats/SessionChat.tsx': 246,
    // The import page (/code?import=…), its own chunk since this batch: the form, jobs, reports, Import from other
    // harness and Claude Code's transfer form. Measured 15.4 kB.
    'src/features/code/views/import/ImportPage.tsx': 17,
    // Settings › AI accounts: Claude Code's accounts and the harnesses, each with the sign-in proxy and its terminal.
    // Measured 21.6 and 18.8 kB.
    'src/app/ai-accounts/claude/ClaudeAccountsPanel.tsx': 24,
    'src/app/ai-accounts/harness/HarnessesPanel.tsx': 21,
    // Settings › Network: the QR code (uqr, 4 kB), the page password and TLS. Measured 17.1 kB.
    'src/app/code/local/NetworkSection.tsx': 19,
    // The Code tab's Members panel: the member picker over Base UI's combobox. Measured 19.6 kB.
    'src/features/code/views/members/MembersView.tsx': 22,
    // Databases: the tab (list, cards, tabs) 20.8 kB; its two form dialogs 25.1 and 23.1 kB, each already lazy, most of
    // each Base UI's combobox form kit (~18 kB) that any form dialog with a picker loads.
    'src/features/databases/route.tsx': 23,
    'src/features/databases/views/DatabaseDialog.tsx': 28,
    'src/features/databases/views/DeploymentDialog.tsx': 25.5,
  },
  // A new tab's load until it has a line of its own (a scaffolded one loads 1.4 kB; the template's smaller tabs 4–14).
  lazyDefault: 15,
};

/** A route's lab budgets: the median of `VITALS_LAB.runs` cold loads must stay at or under each. */
export interface VitalsBudget {
  /** Largest Contentful Paint, ms after navigation start. */
  readonly lcpMs: number;
  /** Total Blocking Time: the sum of every long task's time over 50 ms, from First Contentful Paint until idle. */
  readonly tbtMs: number;
  /** Cumulative Layout Shift (the largest session window). */
  readonly cls: number;
}

/**
 * How `pnpm check:vitals` (tests/vitals) measures: Chromium, a cold cache per run (a fresh context), the CPU slowed
 * `cpuThrottle` times through CDP and the network shaped to `network` (a fast-4G-like link: what makes a serial round
 * trip visible on localhost). Each route loads `runs` times; the median is compared with VITALS_BUDGETS, so one run
 * disturbed by other work on the machine cannot fail the check.
 *
 * `calibration`: a busy machine (other agents, other lanes) slows every run, not just one. A fixed probe of
 * main-thread work (tests/vitals/collect.ts `cpuProbe`, in the same throttled Chromium) took `probeMs` on the quiet
 * workstation the budgets were measured on (107–112 ms with the machine a third busy; 250 ms with every core busy);
 * the check scales the timing budgets by the probe's slowdown right now, from 1 up to `maxScale`, and prints the
 * factor. Re-measure `probeMs` when the budgets are re-measured on another machine.
 */
export const VITALS_LAB = {
  runs: 5,
  cpuThrottle: 4,
  viewport: { width: 1280, height: 800 },
  network: { latencyMs: 40, downloadKbps: 20_000, uploadKbps: 10_000 },
  calibration: { probeMs: 105, maxScale: 2.5 },
} as const;

/**
 * Lab budgets per feature id (its tab, `paths.route(id)`), measured with VITALS_LAB + headroom. Like the size
 * budgets, raising one is a reviewed decision in the commit that needs it, with the reason; `pnpm feature:remove`
 * deletes a removed feature's line (a stale one is skipped and says so).
 *  - LCP and TBT: the measured median × 1.5 (LCP rounded up to 100 ms; TBT at least 300 ms: one long task more on a
 *    busy machine is noise, not a regression). CLS: the "good" threshold, 0.1, for every route.
 *  - Chat (the default route): LCP 1,028 ms before the route preload (tools/vite-plugin-route-preload); CLS 0.249
 *    before the shell reserved the conversation column during the first load (PageFallback).
 *  - Dashboard waits for its data: LCP 1,020 → 962 ms once api.worker started from the route-preload script.
 */
export const VITALS_BUDGETS: Readonly<Record<string, VitalsBudget>> = {
  // Chat's LCP waits for its first messages, which come from api.worker: the integrated batch measured 1,364–1,408 ms
  // (the worker at 160 kB gzip); with 6C, 6F, 6S, 6R and Wave 5 merged the worker is 224 kB and LCP 1,472–1,528 ms;
  // rounds 1 and 2 combined, 1,656–1,760 ms against a raised 1,600. Round 3 (perf) measured 1,068 ms median (probe
  // 101 ms): api.worker starts at 80 kB (each feature's mock and schemas load on its first request), and a first
  // visit's consent banner, the load's largest paint, no longer waits for the chat route: its UI starts with the entry
  // (the route-preload script's `firstVisit`) and mounts by a state update instead of a Suspense retry that committed
  // with the route (~1,550 ms). The chat's own first content (the composer) still arrives ~1,500 ms: its 131 files on
  // the lab's HTTP/1.1 link (docs/backlog.md › Performance). Back at the 1,400 it had before the merges.
  chat: { lcpMs: 1400, tbtMs: 300, cls: 0.1 }, // measured LCP 1,068 ms, TBT 5–19 ms, CLS 0.016
  // Rounds 1 and 2 combined: 1,484–1,508 ms; round 3: 996–1,068 ms (the consent banner's UI starts with the entry).
  // Rounds 1 and 2 combined: 1,244–1,320 ms; round 3: 996–1,112 ms (calendar's mock now loads on its first request).
};
