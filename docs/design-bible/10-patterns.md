# 10 Patterns

How library components combine into screens and interactions. Every pattern names the components to use and a
page in this app that already does it: open that page and copy its shape. When you build a new page, start from
the page type below that is closest, not from an empty file.

The building blocks are in [08 Components](08-components.md); spacing and layout classes are in
[05 Space and layout](05-space-and-layout.md); copy wording is in [02 Voice and copy](02-voice-and-copy.md).

## Page anatomy per page type

Every routed page has one `ShellPage` (or `ShellHeader` when the page owns its scroller) with the one h1, and
every fetched section inside it renders through `StateView`. The header renders in every state. [review]

| Page type                     | Shape                                                                                                    |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| Collection (a list to browse) | `ShellPage`, then `CollectionPage` (four states, "Load more", end marker, announcements)                 |
| Filtered collection           | `ShellPage`; filters (`TextField`, `Select`, `SegmentedControl`) above a `StateView`; filters in the URL |
| Detail (one thing)            | `ShellHeader` with `back` (shown on compact only), the record through `StateView`                        |
| List → detail, side by side   | List in `ShellSidebar` (column on expanded, drawer on medium and compact), the detail is the page        |
| List → detail, two routes     | `/<id>` lists, `/<id>/:itemId` is the detail with a compact back control                                 |
| List → detail, overlay        | The list is the page; the detail opens in a `Sheet` from a URL param (`?person=`)                        |
| Dashboard                     | `ShellPage`, `DashboardGrid` of `Tile`s or server `Widget`s, one `StateView` for the grid                |
| Settings                      | Not a page: the settings dialog (`?settings=<group>`), groups of `SettingsSection`s, one group at a time |
| Auth screens                  | Outside the shell: one centred column, one `Form` per page (the app has none since L.11)                 |

Examples in the app (each goes with its tab when the tab is removed):

- List → detail, side by side: Chat (`ChatPage`).
- Settings: `SettingsDialog` (`src/features/settings`).

### Collection page

- MUST use `CollectionPage` for a paged list without filters: it gives the four states, "Load more" (one page of
  `COLLECTION_PAGE_SIZE`), the end marker and "Loaded N more" announcements. [review]
- A filtered list (search, filters, sort) MAY render its own `StateView`.
  It still pages the same way: `useCollectionPaging()` and `CollectionFooter` from the shell (what CollectionPage
  is built on) give "Load more", the failed page's compact `ErrorState` with Retry, the end marker, focus kept in
  the footer and the "Loaded N more" announcement; the page adds a count line. [review]
- Distinguish **empty** from **no results**: the first-run empty state (illustration `empty`) when nothing exists,
  a "no match" state (illustration `noResults`) when search or filters hide everything, with a Clear filters
  action where the page has one (People). [review]

### Detail page

- The h1 is the thing's name (as it is being typed, for a document). While it loads, the h1 says what is loading;
  when it fails, the h1 says what failed. [review]
- On compact, `ShellHeader` `back` returns to the list. On wider layouts the tab itself is the way back. [review]
- Destructive actions (Delete) go in the header's actions or a `Menu`, and always ask first (Confirmations). [review]

### List → detail

Pick one of three shapes, by how often people switch items:

| Shape                      | Use when                                                | Example                               |
| -------------------------- | ------------------------------------------------------- | ------------------------------------- |
| `ShellSidebar` + page      | People move between items all the time (conversations)  | Chat                                  |
| Two routes                 | Each item is a long piece of work, opened one at a time | Documents                             |
| Page + `Sheet` (URL param) | The list is the main thing; the detail is a quick look  | People (`?person=`), Files (`?file=`) |

- `ShellSidebar` content is mounted once and moves between the column and the drawer; never render the list
  twice. [review]
- A detail in a `Sheet` MUST have its own URL param through `useUrlOverlay()`, so a shared link opens it and Back
  closes it. [review]
- On compact, choosing an item moves focus to the detail's heading; on wider layouts focus stays in the list.
  [review]

### Dashboard

- `DashboardGrid` with `Tile`s in reading order; server-composed tiles render through `Widget`. Tile sizes are in
  [05 Space and layout](05-space-and-layout.md#dashboard-grid). [review]
- Headline figures (`Stat`) first, then charts, then feeds (`ActivityList`). One accent moment on the page. [review]

### Settings dialog

- Settings is the dialog opened by `?settings` (`SETTINGS_PARAM`): `lg` on medium and expanded, `full` on compact.
  A feature adds a `settingsSections` entry to its manifest, never a page. [review]
- Inside it, `SettingsSection` (`headingLevel={3}`) holds `SettingRow`s. A `Switch` applies at once and needs no
  Save button. [review]

### Auth screens

- The app has no sign-in since L.11 (one person, no accounts); these rules are for a host that adds auth screens.
- The layout (outside the shell): one column centred on `--color-bg`, a fraction of `--layout-content-max-width`
  wide, the small `BrandMark` at its start, and the `welcome` `Illustration` above the page. The illustration is
  hidden on compact (the form stays in the first screenful) and in the first-run flow, which has a `Stepper`
  instead and a wider column. [review]
- One `Form` per page with the form pattern below; a server refusal (wrong password) shows above the fields as a
  danger callout and is announced, not as a field error. [review]

## The four states, and where each lives

| State     | Where it renders                                                                                   | Who provides it                                    |
| --------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Loading   | In the section, where the content will be: a `Spinner` named "Loading {section}" over a `Skeleton` | `StateView` (pass `loading` for a better skeleton) |
| Error     | In the section: `ErrorState` with the catalog text for the code, Try again, the request id         | `StateView` with `toAsyncState()`'s retry          |
| Empty     | In the section: `EmptyState` with an illustration (pages) or an icon (sidebars, panels)            | `StateView` `isEmpty` + `empty`                    |
| Populated | Your content                                                                                       | `StateView` `children(data)`                       |

- MUST render every fetched section through `StateView`, one per independently loading section. A page with two
  sources (a list and a sidebar) has two. [test: tests/e2e/shell/states.spec.ts]
- MUST keep the page header and the controls that do not need the data (search, filters, New) outside
  `StateView`. [review]
- Open every state with `?mock=<endpointId>:loading`, `:error` or `?mock=empty` before you call a page done.
  [review]

## Forms and validation

Use `Form` with each field's `error` and let `Form` show the `ErrorSummary`. The steps are in
[08 Components › The form pattern](08-components.md#the-form-pattern).

- **Validate on submit,** never on every key, and never move focus while the user types. Clear a field's message
  as soon as the user changes that field (`useAuthForm`'s `clear`). [test: packages/ui/src/Form/Form.test.tsx]
- **One message, two places:** the field's `error` and the summary's link say the same words, in field order.
  [review]
- **Server refusals** that are not about one field (wrong password, a conflict) go above the fields as a danger
  `Callout` (`useAuthForm` keeps them as `failure`), and are announced. A server error about one field becomes that
  field's `error`. [review]
- **The submit button** shows `loading` while the request runs and stays focusable; never disable it to block
  double submits (ignore the second submit instead). [review]
- **A form in a dialog** puts its actions in the `Dialog` `footer` and `ErrorSummary` takes `headingLevel={3}`.
  [review]

## Confirmations

Ask before an action that destroys something or cannot be undone. Example: deleting a conversation
(`src/features/chat/sidebar/conversation-actions.tsx`).

- **When:** delete, discard, leave, overwrite. Not for actions that can be undone: do them, then offer Undo in a
  toast. [review]
- **How:** `useConfirm()` from an event handler (`await confirm({…})` resolves `true` or `false`), or a
  `ConfirmDialog` when the page already holds the state. [review]
- **Wording:** the title is the question with the thing's name ("Delete Brand assets?"); the description says the
  consequence ("Everything inside it is deleted too. This can't be undone."); the confirm label is the verb alone
  ("Delete"), never "OK" or "Yes". [review]
- **Tone:** `tone="danger"` for anything destructive: the confirm button becomes a danger button. [review]
- **Focus:** starts on the safe action (Cancel), so a stray Enter never destroys anything. Do not move it.
  [test: packages/ui/src/ConfirmDialog/ConfirmDialog.test.tsx]
- **After:** on success, say what happened in a toast ("Deleted Brand assets") and move focus somewhere that
  exists (the list, the page's h1). On failure, a danger toast with the catalog text of the error code. [review]

## Overlays: intrusive vs non-intrusive

Two kinds of overlay, one kit (`packages/ui/src/Overlay`; adding a preset: [add-an-overlay-preset](../recipes/add-an-overlay-preset.md)).
A **Popout** is non-intrusive: it points at something, the page stays usable, a press outside or Escape closes it.
A **Modal** is intrusive: it covers the page with the brand scrim (`--color-overlay`), makes it inert and traps
focus until it is answered. Intrusive modals are rare: only for a decision that must block work.

| The need                                                  | Use                                                              | Dismiss                                    |
| --------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------ |
| A name for an icon control                                | `Tooltip` (text only)                                            | Leaves with the pointer or focus           |
| A hint with a link or a button in it                      | `Popout` preset `tooltip-rich` (hover or keyboard focus)         | Outside, Escape, focus leaving             |
| "What is this?" beside a label                            | `Popout` preset `info`                                           | Outside, Escape, Close                     |
| A quick look at a person, file or task                    | `Popout` preset `preview` (pin it to keep it); a link: HoverCard | Outside, Escape, focus leaving             |
| A short edit in place (rename, a link, a note)            | `Popout` preset `form`                                           | Escape, Close (an outside press keeps it)  |
| Actions on a thing                                        | `Popout` preset `menu` (`Menu`), `context-menu` (`ContextMenu`)  | Outside, Escape, picking one               |
| More of a tab or a rail item, kept open while you work    | `Popout` preset `from-tab` / `from-rail`, pinned                 | Outside, Escape, Close; pinned: Close      |
| One tip, or a first-run walk                              | `Popout` preset `coachmark`; `Tour` for several steps            | Escape, Skip, Done                         |
| What an AI action made, in place                          | `Popout` preset `ai-result` (never a Modal)                      | Escape, Close, its actions                 |
| A focused task the user started (a form, a share)         | `Dialog` / `FormDialog` (Modal `any`)                            | Escape, backdrop, Close                    |
| A task whose half-typed input must not vanish by accident | `Modal` `explicit`                                               | Close or an action only                    |
| Confirm one destructive action                            | `useConfirm()` / `ConfirmDialog`                                 | Escape cancels; no backdrop                |
| A destructive act on something big (a project, a team)    | `useModal().open('destructive-typed', …)`                        | Cancel; Delete only once the name is typed |
| A choice that must be made before going on                | `useModal().open('decision', …)` (Modal `required`)              | Only a choice                              |
| An alert the user must acknowledge                        | `useModal().open('critical-alert', …)`                           | Only acknowledging it                      |
| New terms or a policy to accept                           | `useModal().open('terms', …)`                                    | Only Accept (or Decline, when offered)     |
| Prove who you are before a sensitive action               | `useModal().open('reauth', …)`; several ways: `ReauthDialog`     | Cancel or Confirm                          |
| A blocking setup form (name the workspace)                | `useModal().open('blocking-form', …)`                            | Only submitting it (Cancel when offered)   |

- **Rare:** reach for a `required` modal only when work truly cannot go on without the answer. Everything else is
  a Popout, a Sheet, a Dialog the user opened, or a banner. [review]
- **One at a time:** blocking modals queue (`priority`: `critical`, `high`, `normal`); two never stack.
  [test: packages/ui/src/Modal/Modal.test.tsx]
- **AI and agents never block:** an AI or agent never opens a `required` modal directly. It asks for an approval,
  or shows its output in a Popout (`ai-result`). The only door is `useAgentModal()` (`src/app/overlays/agent-modal.ts`),
  which refuses a `required` config unless the app's policy allows it (`CAPABILITIES.overlays.agentRequiredModals`,
  off by default). [test: tests/unit/overlays/agent-modal.test.ts]
- **Focus:** a Popout that takes focus gives it back to its trigger; hints and AI output never take it. A Modal
  traps it and gives it back to its opener; its first focus is the safe choice. [test: packages/ui/src/Popout/Popout.test.tsx]
- **Phones:** a Popout whose preset says `phone: 'sheet'` becomes a bottom Sheet on the compact layout; a Modal
  stays centred, with the page's inline padding. [test: tests/e2e/shell/overlays.spec.ts]
- **Pinning:** a preview or a tab's popout may be pinned into a floating panel (drag its bar, or the arrow keys on
  Move) or docked to the inline-end edge; it stays while the page is used, and Close returns focus to its trigger.

## Security and sensitive actions

Account security asks people to protect themselves; the words and the order of the steps decide whether they do.
The server decides; the UI explains, asks and asks again. The app's own security screens went with server mode
(L.11); these rules stay for the kit's security components and any host that adds sign-in.

- **Say why, then what happens.** Each section opens with one line of benefit ("Your password alone won't get anyone
  in"), never fear. A destructive step confirms with the consequence in plain words ("Your recovery codes stop
  working"), the danger tone and the verb ("Turn off"), as in Confirmations above. [review]
- **State in words.** On / Off, "8 recovery codes left", "This device", "Blocked": a `StatusIndicator` or `Badge`
  carries it; colour only echoes it (`SecurityMethodRow`, `LoginEventRow`). Running low on recovery codes is a
  warning fact, not an alarm. [review]
- **Ask again, don't refuse.** A sensitive action the server guards with `reauth_required` opens the `ReauthDialog`,
  then continues by itself: the user never repeats the click. Offer every way the account has (password, passkey,
  authenticator code), the first one chosen; closing the dialog cancels quietly (no error toast). [review]
- **Secrets are shown once, and only on purpose.** A set-up key sits behind "Can't scan it?" (open from the start on
  phones, where the phone is the authenticator); recovery codes show once, with Copy all and Download, and the flow
  ends only after "I've saved my recovery codes" is ticked. Never put a secret in a toast, a URL, a log or an
  announcement. [review]
- **Every QR code has a typed alternative** (`AuthenticatorSetup`: the key with its settings), and the code itself
  keeps a light plate in dark mode and forced colours (`QrCode`). [review]
- **One code field per code:** `OtpField` (a full code submits; a paste fills every box); the recovery-code switch is a
  plain button under it, not a second field. Wrong codes say what to try next ("Try the newest code from your app"),
  never which part was wrong. [review]
- **"Trust this device"** is opt-in, unticked, with its duration and a shared-computer warning in the description.
  [review]
- **Signing out others is reversible only by signing in again**: confirm "Sign out of all other sessions", never
  the current device from the list (that is Sign out). "This wasn't me" confirms, signs out everywhere and lands on
  the reset page with the email filled in, and a toast saying what happened. [review]
- **Passkeys are offered only where the platform can make them** (`Platform.passkeys`); elsewhere one line says
  why there is no Add, and the list stays so old passkeys can be removed. A dismissed passkey prompt is not an error.
  [review]
- **CAPTCHA** is a last resort, behind the capability: a `CaptchaSlot` above the submit button with the vendor's
  notice; a failed check says so in the slot and sends nothing. [review]

## Approvals: asking before an action runs

Anything that acts for the user (an agent's tool call, a model's draft, an automation, a mail send, a payment, a
coding command, a research plan) asks with one record, an approval request, and one card draws it everywhere:
`ActionApprovalCard` in a reply, the approvals center and the inbox; `PlanApprovalCard` for a long run's plan;
`PermissionPrompt` (the coding agent) on the same parts. Build your own: [build-your-own-approval](../recipes/build-your-own-approval.md).

- **Show what will happen, not what was asked.** The preview draws the action itself (the email as it will be sent,
  the diff, the amount and payee, the command), then who asks, why, and the risk in words (never colour alone). An
  unknown preview kind still shows its data as key-value pairs. [test: packages/ui/src/Approval/ActionApprovalCard/ActionApprovalCard.test.tsx]
- **Care grows with risk.** Low risk: one press (in bulk or one tap where allowed). Medium: one press, never in bulk.
  High and critical: a recent sign-in, and the preset's confirmation (a press-and-hold for a payment, a typed
  phrase for a delete). A reject that the agent must learn from asks for a reason.
  [test: tests/unit/features/approvals/api.test.ts] <!-- feature: approvals -->
- **Edit, then approve.** When the request offers fields, the person can change the arguments; approving runs
  exactly the edited ones, and the outcome says it was edited.
  [test: tests/unit/features/approvals/center.test.tsx] <!-- feature: approvals -->
- **One record, every place.** Deciding in the chat updates the center and the other way round; the card then shows
  who decided, how, and what the action did. A notification opens the request; medium and higher risk is never
  approved from a notification.
  [test: tests/e2e/shell/approvals.spec.ts] <!-- feature: approvals -->
- **Dry runs teach.** A model the organisation has not trusted yet runs as a dry run: the same cards, nothing is
  executed, and the agent reads the decisions and comments as feedback.
- **Keys and phones.** The center's keys (J/K, A, R, E, C, X) never fire while typing and are listed in the
  keyboard help; on a phone one request fills the page with Previous / Next for a quick review.
- **The countdown is a hint.** The card counts down to the expiry; the server decides what expiry does (reject by
  default).

## Consent and privacy choices

Ask before anything optional runs, and make saying no as easy as saying yes. The app's consent banner and privacy
choices went with the privacy group (L.11); these rules stay for the kit's `ConsentBanner` and `ConsentPreferences`.

- **Equal prominence:** "Reject all" and "Accept all" are the same kind of button, the same size, side by side
  (`ConsentBanner`, `ConsentPreferences` draw them so). Never a primary Accept beside a link-styled Reject, never a
  Reject hidden behind Customise. [test: packages/ui/src/Privacy/ConsentBanner/ConsentBanner.test.tsx]
- **Nothing pre-ticked:** optional categories start off; only `necessary` is on, without a switch ("Always on").
  [test: packages/ui/src/Privacy/ConsentPreferences/ConsentPreferences.test.tsx]
- **No walls, no traps:** the banner is a region, not a modal; the app works behind it and focus moves freely. After
  an answer, focus goes to the page's heading. [review]
- **No pressure:** plain words, no guilt ("No thanks, I don't care about…"), no countdowns, no nagging after a
  refusal, the same wording for both answers. Ask again only when the policy changes, and say so. [review]
- **Honest effect:** a refused category runs nothing, sends nothing and queues nothing; Global Privacy Control
  counts as a refusal. [review]
- **Easy to change:** "Privacy choices" is in the settings and at the foot of the auth and legal pages, and changing
  a choice takes effect at once. [review]
- **Agreements are not consent:** accepting the terms at sign-up is an unticked `TermsAgreementField`, separate
  from consent to optional processing; never bundle them. [review]

## Toasts, banners, inline errors and notifications

| Message                                                                              | Use                                          | Example                                           |
| ------------------------------------------------------------------------------------ | -------------------------------------------- | ------------------------------------------------- |
| A passing outcome of the user's own action ("Event created", "Couldn't delete it")   | `useToast()`                                 | Calendar, Files, Documents                        |
| A situation about the whole page that lasts (offline, a version conflict, read-only) | `Banner`                                     | The document conflict banner (Reload / Overwrite) |
| A problem with one field                                                             | The field's `error` (and `Form`'s summary)   | Sign in, the event dialog                         |
| A section that failed to load                                                        | `ErrorState` (through `StateView`)           | Every page                                        |
| A note inside the content (a tip, a server refusal)                                  | `Callout`                                    | The auth pages' refusal                           |
| Something that happened elsewhere, for later                                         | The notification center (`NotificationList`) | The bell in the rail and the compact header       |

- MUST NOT put an error the user must act on only in a toast: toasts leave. Use a banner, a field error or an
  `ErrorState`. [review]
- MUST NOT show a toast for something the screen already shows (a new row in the list). [review]
- A `Banner` stays until its situation ends or the user dismisses it; `announce` it once when it appears. [review]
- Notifications are server data (`GET /v1/notifications`), never created by the client for its own actions.
  [review]

## Optimistic updates and rollback

Apply the change to the cache at once, put the old value back if the server refuses, then let the server's
answer win. The pattern, with TanStack Query's `useMutation`:

1. `onMutate`: `cancelQueries` for the keys you touch, read the current data, write the new data, return the old.
2. `onError`: write the old data back and say what failed (a toast with the catalog text of the code).
3. `onSuccess`: write the server's answer (its counts and versions are the truth).
4. `onSettled`: invalidate the lists that might have moved.

Examples: `useMarkNotificationsRead` (`src/app/shell/notifications/use-notifications.ts`), the settings mutations
(`src/features/settings/use-settings.ts`, which overlay pending changes instead of writing the cache).

- SHOULD be optimistic for small, likely-to-succeed changes the user expects to see at once: mark read, rename,
  pin, a rating, a toggle. [review]
- SHOULD NOT be optimistic for creates the server shapes (ids, ordering) or for deletes that need a confirmation:
  wait, then update. [review]
- MUST roll back on failure; never leave the cache showing what the server refused. [review]

## Autosave

The document editor saves on its own. Its status line is the only saving feedback: no toasts per save.

| `saveState` | Says                       | When                                                                              |
| ----------- | -------------------------- | --------------------------------------------------------------------------------- |
| `idle`      | nothing                    | Untouched since it opened                                                         |
| `saving`    | "Saving…"                  | From the first keystroke until the server has the text on screen                  |
| `saved`     | "Saved"                    | The server has exactly what is on screen                                          |
| `offline`   | "Offline — changes kept"   | A network failure; it retries when the browser is back online                     |
| `error`     | "Couldn't save" with Retry | Any other failure (`onRetrySave`)                                                 |
| `unsaved`   | "Unsaved changes"          | Autosave is off (`CAPABILITIES.documents.autosave`); a Save button and Mod+S save |

- One save at a time, each with the version it was written from; edits made meanwhile go in the next save
  (`useAutosave`, `AUTOSAVE_DELAY_MS` after typing pauses).
- A version conflict stops saving and shows a `Banner` (Reload or Overwrite); it never overwrites silently.
  [review]
- Leaving the page with unsaved edits sends them once more. The user's typing always wins on screen. [review]

## Writing surfaces

Where people write, the template has one editor per kind of text, all storing the same thing:

| Text                                   | Surface                                                                             | Stores                   |
| -------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------ |
| A document, the canvas, an email       | `RichTextEditor` (WYSIWYG), with a "Markdown" source view                           | markdown (HTML for Mail) |
| Markdown on purpose (a template, docs) | `DocumentEditor` (source, Split, Preview)                                           | markdown                 |
| A chat message                         | `ComposerField` (plain); `RichTextEditor` composer variant with `chat.richComposer` | markdown                 |
| A short answer in a form               | `TextArea`                                                                          | text                     |

- Storage never depends on the editor: switching `documents.richText` or `chat.richCanvas` changes no stored text,
  and the round trip is stable ([normalisations](../recipes/use-the-rich-text-editor.md#normalisations)). [test:
  tests/unit/rich-text/round-trip.test.ts]
- A document that was only opened is never saved: the editor writes its value only on an edit. [test:
  packages/ui/src/RichText/RichTextEditor/RichTextEditor.test.tsx]
- The rich editor is a labelled multi-line textbox; its toolbar is one tab stop (Alt+F10 there, Escape back); "/"
  and "@" keep focus in the text; its keys are listed in the "?" help while it is on screen
  (`useRichTextShortcutsHelp`). Phones get a short toolbar; every block stays one "/" away. [review]
- Pasted Word, Docs or web content arrives clean (no styles, comments or Office tags; lists as lists), and nothing
  pasted or loaded may write a `style` attribute (CSP). [test: packages/ui/src/RichText/RichTextEditor/paste-html.test.ts]
- Images in text upload through the app's uploads and load through the media proxy; someone else's image waits for
  "Load image", as in messages. [review]
- Saving feedback is the status line under the editor (`EditorStatusBar`), as in Autosave above. [review]

## Empty states and illustrations

- A page-level empty state uses `EmptyState` with an `illustration`: `empty` (nothing yet), `noResults` (filters
  or search hide everything), `offline`. A sidebar, panel or table cell uses `icon` instead. [review]
- The title says what is missing ("No documents yet"); the description says what will appear or what to do; the
  `action` is the one next step ("New document", "Clear filters"). [review]
- `welcome` is for the auth layout only. Illustrations are decorative: never put information in them
  ([07 Graphics](07-graphics.md)). [review]

## Loading: skeleton, spinner or swell

| Wait                                                                           | Use                                                                                                          |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| A section's first load                                                         | `StateView`'s loading state: `Spinner` + `Skeleton` (or your own `loading` skeleton shaped like the content) |
| A small part inside loaded content (a profile header, a lazy settings section) | `Skeleton` alone, in the part's shape                                                                        |
| A whole lazy route while its code loads                                        | The shell's page fallback (`Spinner` `size="lg"`); nothing to add                                            |
| A button's own request (Save, Sign in, Load more)                              | The button's `loading`                                                                                       |
| A reply or a message on its way                                                | `SwellIndicator` (`compact` in a list row)                                                                   |
| A task with a measurable end (an upload)                                       | `ProgressBar`                                                                                                |

- MUST NOT replace loaded content with a spinner while it refreshes: keep it on screen (`placeholderData`) and
  refetch quietly. [review]
- A `Skeleton` is decorative; the region carries `aria-busy`. [review]

## Search and filters in the URL

- Search text, filters, sort and view of a collection SHOULD live in the URL, so a reload, a shared link or Back
  shows the same list. Use `useUrlSearchText()` and `useSetSearchParam()` (`src/app/url-search.ts`) rather than
  writing the debounce again. [review]
- Write them with `useUpdateSearchParams()` (or `useSetSearchParam()`) and `{ replace: true }`, so typing does not
  fill the history; a folder or a person opened on purpose pushes an entry. Never react-router's own setter: its updater
  starts from the last render, so a second change before a re-render drops the first. [review]
- The field answers every key at once; the query (and the URL) follows after a short pause. A URL change from
  Back or a link replaces what the field holds. [review]
- Announce the result count once the search has answered, not on every key. [review]
- An overlay's open state is a param too (`?settings`, `?person=`, `?file=`), through `useUrlOverlay()`. [review]

## Side panels: SplitPane or Sheet

| Need                                                                                   | Use                                                          | Modal? |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------ |
| Two views that share the width for a long time, user-sized (an editor and its preview) | `SplitPane` (medium and expanded)                            | No     |
| A quick look or a side task over the page (a person, a file's details)                 | `Sheet` `edge="end"`                                         | Yes    |
| A panel you work beside on wide screens (a tuning panel)                               | `Sheet` with `modal={false}`                                 | No     |
| A short list of choices on a phone (notifications, "More")                             | `Sheet` `edge="bottom"` (or `Dialog` `presentation="sheet"`) | Yes    |

- On compact there is no room for two panes: `SplitPane` stacks or shows one (`compact`), and a side panel
  becomes a `Sheet`. `DocumentEditor` does this itself (Split becomes Edit / Preview tabs). [review]
- A modal `Sheet` traps focus and returns it; a non-modal one closes only with Escape or its Close button, and
  focus stays where the user put it. [review]
- Panels beside the chat timeline follow [05 Space and layout › Split panels](05-space-and-layout.md#split-panels).

## Consent and permissions

Whenever something outside the person's own hands gets access — an integration, a plugin, an OAuth app, an API key —
the person decides with the facts in front of them. The parts: `ConsentDialog` (the step), `ConsentPanel` (its body),
`ConsentHeader` (who), `ScopeList` / `ScopeItem` (what), `CheckboxGroup` (choosing scopes), `SecretDialog` (handing over
a secret). The words are the `platform` copy module's, so a scope reads the same on every screen and on the backend's
own OAuth page.

- **Ask at the moment of use**, never up front: the consent step opens from Install, never on page load.
- **Say who is asking**: the name, what it is (integration, plugin), the publisher, and whether the platform verified
  them. An unverified publisher gets a warning line in words, not just a missing badge.
- **Say what it can do in the person's words**, grouped as "It can see" and "It can do" (a plugin: "It can", "It
  adds", "It listens for"). Lead with the effect ("Read your messages"), then the detail; the machine name
  (`messages:read`) follows small, for those who want it. Anything that reaches private content or acts for the person
  is marked **Sensitive** — in words, with the warning tone only echoing it.
- **Ask for the least.** A grant is exactly what is listed: never a hidden extra, never "and more". A request for more
  later is a new consent.
- **Make declining safe**: Cancel is the default focus (`initialFocus`), Escape and the backdrop cancel, and nothing
  happens until Allow. The Allow button names the action ("Allow and install").
- **Say how to undo it**: a note on the consent screen says where to remove it; the details sheet and the Plugins view
  show what was granted, with Uninstall (confirmed with `useConfirm`, `tone: 'danger'`).
- **Secrets are shown once.** A created key or secret appears in a `SecretDialog` with Copy and the warning that it
  will not be shown again; afterwards only a preview (`key_live_…4f2a`). Rotating asks first and says that the old one
  stops working at once.
- **Choosing scopes** (keys, OAuth apps) is a `CheckboxGroup` grouped by what the scope is about, with "Select all" per
  group and Sensitive badges; the description says to give only what is needed.
- **Sandboxed code says what it is**: a plugin's notices are toasts titled with its name; its panel's title names the
  plugin. Nothing a plugin draws can pass for the app's own UI outside its frame.

## Keyboard shortcuts

- Register every shortcut in the app-wide registry (`useShortcutRegistry()`), never with a `keydown` listener of
  your own. Entries yield to open dialogs, menus and popovers and to IME composition. [review]
- Bind per runtime: `{ default: 'Mod+K' }`, or `web` / `tauri` when a chord belongs to the browser (New chat is
  `Mod+N` in the native app, `Mod+Shift+O` on the web). Ids are unique: registering an id twice throws. [review]
- Give a shortcut a `label` (catalog text) to list it in the keyboard-shortcuts help ("?"), which reads the
  registry; leave the label off only for contextual keys (Escape stopping a reply). [review]
- Put `aria-keyshortcuts` on the control that does the same thing (`registry.ariaKeyShortcuts(id)`), and show the
  chord with `Kbd`. [review]
- **No conflicts:** the registry refuses a chord another shortcut already binds on that runtime (it throws at
  registration). Shortcuts with a `when` may share one (each acts only in its own context); they are tried first,
  and the one without `when` is the fallback. Taken today: `Mod+K` (palette), `?` (help), `Mod+/` (focus the
  composer), `Mod+N` / `Mod+Shift+O` (new chat), `Mod+S` (save a document), Escape (stop a reply), and in the
  native app `Mod+=`, `Mod++`, `Mod+-`, `Mod+0` (zoom). A feature's bindings are checked against the shell's in
  its tests (`tests/unit/shell/shortcut-bindings.ts`). Never take a chord the browser or the OS owns on that runtime.
  [test: src/lib/keyboard.test.ts] [test: tests/unit/shell/shortcut-conflicts.test.ts]

## Permissions: ask in context, after a soft ask

A browser or OS permission (notifications, push, the microphone, location) is asked once: a refusal sticks, and the
app cannot ask again. So the app asks only when the user meets the reason, and explains first.

- MUST NOT ask on load, on sign-in, or from a timer. Ask from the user's own gesture, where the permission is used
  (the push section of the settings, the microphone button). [review]
- Before the browser's prompt, a soft ask (`SoftAsk`; for push `PushSoftAsk`): why it helps, what the user gets,
  "Your browser asks for permission next", then accept or Not now. Only accept calls the real prompt, inside the same
  click (Safari ignores a prompt asked after an await). [review]
- Not now is remembered: do not show the soft ask again on its own; the setting stays where the user can turn it on.
  A refused permission shows how to allow it in the browser instead of a button that cannot work (`blocked`).
  [review]
- An unsupported platform or an unconfigured build says so in the setting's description, disabled. [review]

## Safety: flagged, withheld and blocked content

Content the backend flagged (an assistant reply's `safety`) or the user chose not to see (a blocked person's
message) is shown with care: the user learns what happened and keeps the choice.

- One component decides by the verdict: `SafetyGate` (`warn` → `SafetyBanner` over readable content; `blur` →
  `BlurredContent`, hidden until "Show anyway"; `withhold` → `WithheldNotice`, nothing to reveal). Never hand-roll a
  blur or a warning. [review]
- Hidden content is hidden from everyone: inert and `aria-hidden` under its cover, so a screen reader does not read
  what a sighted user cannot see; showing it never moves the page. A blocked person's message mounts only once shown
  (`BlockedNotice`). [test: packages/ui/src/Moderation]
- Say why in plain words, never blame: "This reply may be inaccurate or harmful", "Message from a blocked person".
  The categories come from the reason registry in words, not codes. [review]
- Every notice about content offers Report where reporting is on; a report confirms what happens next
  (`ReportReceipt`) and the user can follow it (Settings › Your reports). Blocking asks first, says what it does, and
  is undone from Settings › Blocked people. [review]

## Capabilities: switching a feature off without holes

A capability is optional behaviour inside a tab or the shell (`config/capabilities.ts`). Off, it MUST leave no
trace a user could notice. [test: tests/unit/shell/essentials-off.test.tsx]

- **Remove, do not disable:** the control is not rendered at all, never shown greyed out. [review]
- **Close the gap:** the layout around it re-flows with no empty slot, divider or orphan heading: a header with no
  actions has no actions area; a menu loses the item and any separator next to it. [review]
- **No dead ends:** links, commands, shortcuts and settings rows that lead to it go too (the palette's search
  control, Mod+K and "?" all go with `commandPalette.enabled`). Copy that mentions it MUST NOT stay behind (an
  empty state that says "drop files here" when uploads are off). [review]
- **No requests:** its endpoints are never called and its subscriptions never start. An off-state test asserts
  both. [test: tests/unit/features/chat/capabilities-off.test.tsx]
- **Cross-tab actions** check that the target tab ships: the People sheet shows Message and View files only when
  chat and files are enabled. [review]
- How to add one: [add-a-capability](../recipes/add-a-capability.md).

## Responsive behaviour per layout class

| Page type               | `compact`                                             | `medium`                 | `expanded`                      |
| ----------------------- | ----------------------------------------------------- | ------------------------ | ------------------------------- |
| Navigation              | Bottom tabs, "More" past the limit                    | Rail                     | Rail                            |
| List → detail (sidebar) | One pane: the list, or the detail with a back control | Drawer list, detail page | List column beside the detail   |
| List → detail (routes)  | Detail header has a back control                      | Tab returns to the list  | Tab returns to the list         |
| Collections             | One column of rows or cards                           | Rows or a grid           | A table (`DataTable`) or a grid |
| Detail overlays         | `Sheet` from the end, all but one touch target wide   | `Sheet` from the end     | `Sheet` from the end            |
| Editor with preview     | Edit / Preview tabs                                   | `SplitPane`              | `SplitPane`                     |
| Dashboard               | Two narrow columns                                    | Two columns              | Four columns                    |
| Settings dialog         | `full`                                                | `lg`                     | `lg`                            |
| Notifications           | Bottom `Sheet` from the header's bell                 | `Popover` from the rail  | `Popover` from the rail         |
| Workbench (the Lab)     | Section list, then the section with a back control    | Drawer list, section     | Grouped list beside the section |

- Switch structure with `useShellLayout()`; style per layout with `[data-layout]`, never a media query.
  [stylelint: local/media-no-literal-length]
- The same data, the same order and the same actions in every layout; only the arrangement changes. [review]
- Check 320 px wide and 200% text: nothing scrolls sideways and the main content keeps room.
  [test: tests/e2e/reflow.spec.ts]

## The "More" overflow on phones

- Compact shows at most `COMPACT_NAV_MAX_TABS` bottom tabs. With more nav features, the bar keeps that many minus
  one (the highest `navPriority`) and adds "More", a bottom sheet listing the rest in nav order.
  [test: tests/unit/shell/nav-overflow.test.tsx]
- While the current page is one of them, "More" shows as the current tab. [test: tests/unit/shell/nav-overflow.test.tsx]
- Give a new tab a `navPriority` that says how often people need it on a phone, not how new it is. The rail
  always lists every tab, in `FEATURES` order. [review]
- Do not add a second overflow inside a page for navigation; "More" is the only one. [review]

## Pseudo-locale and hard-coded text

Open any page with `?pseudo` (dev and e2e builds): catalog text shows as `⟦…⟧` and grows, so text that is not
from the catalog stands out and layouts that cannot take longer words break visibly. Every route is checked this
way. [test: tests/e2e/shell/pseudo-locale.spec.ts]

## Coding workspace patterns

A coding workspace (an IDE around an agent) is built from the coding library (`packages/ui/src/Code`,
[08 Components › Coding workspace](08-components.md#coding-workspace)); the architecture and its seams are in
[coding architecture](../coding-architecture.md).

**Layout per layout class.**

| Layout           | What it is                                                                                                                                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| expanded         | `WorkspaceLayout`: side bar (`PanelTabs` of Files, Search, Changes, Checkpoints), the editor group (`EditorTabs` over a `CodeEditor` or a review `DiffView`, in a `CodePane`) over the bottom panel (`PanelTabs` of Terminal, Tests, Problems, Output), the agent column, a `StatusBar` |
| medium           | The same frame with the agent column closed until asked for (a header toggle), so the editor keeps its width                                                                                                                                                                            |
| compact (phones) | Review views only, as `PanelTabs`: Files (read-only), Changes (diffs), Approvals (what waits for the user, with its count), Agent. No terminal, no editing                                                                                                                              |

- Review first on phones: what a person does on a phone is read what the agent did and decide (approve, reject,
  restore), not type code. Keep editing, terminals and test runs to the wider layouts. [review]
- Every pane holds its own four states (a tree that fails to list, a file that cannot load, a search with no
  matches, a panel with nothing yet): `ErrorState compact` with Retry, an `EmptyState` with the one next step, a
  `Skeleton` while loading. A failing pane never blanks the workspace. [review]
- Size the splits once (`defaultSizes`) and keep what the user dragged for the session (`onSizesChange`); the side
  bar collapses with Enter on its separator. [test: packages/ui/src/Code/WorkspaceLayout/WorkspaceLayout.test.tsx]

**The agent never acts unseen.**

- In `ask` mode an edit arrives as a pending `FileEditCard`: Accept or Reject per hunk or all, and Review opens it
  as a `DiffView` with the same per-hunk actions. Never apply an agent's edit without a decision the mode allows.
  [review]
- A command, a test run or a repository change asks first (`PermissionPrompt`: allow once, allow for the session
  with the rule named, deny); the prompt announces itself and never takes focus. [review]
- A checkpoint before the first edit of a turn makes every turn undoable ("undo the agent's last change" restores
  the newest), behind a `ConfirmDialog` that says what is lost. [review]
- Show the session's permission mode where the user acts (`PermissionModeBadge` in the agent's header and the
  status bar; `PermissionModeSelect` under the composer). Offer `bypass` only where the host allows it. [review]
- Commits skip the repository's git hooks unless the project turns them on (`CommitBox` says which): a hook is code
  from the repository. [review]

**Keyboard.**

- Trees: arrows, Home/End, typeahead, Enter opens (`FileTree`, `SearchResults`, `ProblemsList`, `TestResults`).
  Editor tabs are manual-activation tabs (arrows move, Enter opens, Delete closes); the panels' tabs are tabs. The
  editor keeps Tab for indenting and Escape then Tab to leave it. [review]
- The Code tab walks them by keyboard. [test: tests/e2e/shell/code.spec.ts] <!-- feature: code -->
- Commands that act on the workspace (go to file, run the tests, a new terminal) are palette commands of the tab's
  manifest, never a keydown listener of the page. [review]

**Lifecycles and weight.**

- Whatever a workspace opens (terminals, test runs, a local host session) ends when the user leaves the project or
  the tab: the workspace backend's dispose is the one place that closes it. [review]
- The engines (CodeMirror, the merge view, xterm.js, each grammar) load on first mount in their own chunks; a page
  that only lists files or shows a card never downloads them. [test: scripts/check-size.ts]

## The AI workbench (the Lab)

Everything that sets up, tests, watches or governs the AI is a **workbench module**: assistants, prompts, knowledge,
memory in depth, tools, connectors, evals, experiments, traces. A module is contributed by the feature that owns it
(its manifest's `workbench` list) and shown wherever `config/workbench.ts` places it: a section of the Lab (the
default), a view of its owner's page, its own tab, a settings section, an admin section, or nowhere (`'off'`, folded
out of the build). Recipe: docs/recipes/add-a-workbench-module.md.

- The Lab's navigation is grouped (Build, Knowledge, Models, Evaluate & train, Orchestrate, Observe, Govern; a
  Developer group in dev builds). A group shows only when it has modules; groups are a registry
  (src/app/workbench/groups.ts), never a list in a page. [review]
- Expanded shows the grouped list beside the section, medium in the drawer; compact shows the list, then the
  section with a back control, and moves focus to the section's heading. [review]
- The page heading stays "Lab"; the module is the section's heading and description. A module never brings its own
  page chrome, so the same panel works as a tab, a settings section or an admin section. [review]
- Moving a module is a placement change (`pnpm workbench:place <module> <placement>`), never a code edit: old
  addresses (`/<module>`, `/<owner>?view=<module>`, `/lab/<module>`) redirect to where it lives now, with its
  params. [test: tests/unit/workbench/placement.test.ts]
- A page that gave a module away links to it ("Elsewhere": in the Lab, in its own tab, in Settings), so nothing
  disappears from where people learnt to find it. [review]
- Every user keeps Settings › Projects & data › Memory (turn memory off, how many notes, a link to the Memory
  module) wherever the memory module lives; the notes are listed only in the module. [review]

<!-- feature: lab -->

- The Lab's grouped navigation, its compact list and back control, and its redirects are tested.
  [test: tests/unit/features/lab/workbench.test.tsx] [test: tests/e2e/shell/lab.spec.ts]

<!-- /feature -->
<!-- feature: agents -->

- The Agents page keeps runs and spaces and links to the modules it gave away.
  [test: tests/unit/features/agents/workbench.test.tsx]

<!-- /feature -->

<!-- GENERATED:workbench-modules -->

_Generated by `pnpm docs:gen` from config/workbench.ts (`pnpm workbench:place` and `pnpm feature:remove` keep it current). Do not edit by hand._

| Module             | Owner  | Placement    | What it is                                                                                                                                                                                                      |
| ------------------ | ------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runs`             | agents | `'owner'`    | Background agent runs: start a long task, follow its steps, read its result.                                                                                                                                    |
| `assistants`       | agents | `'lab'`      | Custom assistants (presets): instructions, tools, knowledge and a default model.                                                                                                                                |
| `prompts`          | agents | `'lab'`      | The prompt library: save, edit, share and delete prompts.                                                                                                                                                       |
| `compare`          | lab    | `'lab'`      | One prompt answered by two or three models side by side (capability `lab.compare`).                                                                                                                             |
| `tools`            | agents | `'lab'`      | The tool registry: every built-in and connector tool with its permission (allow / ask / never).                                                                                                                 |
| `connectors`       | agents | `'lab'`      | Connectors (MCP servers): add one, authorize it, its tools and their permissions.                                                                                                                               |
| `spaces`           | agents | `'owner'`    | Spaces: instructions and files shared by the conversations created in them. Stays on the Agents page: people organise their everyday chats there, and Projects take it over as their AI context later.          |
| `knowledge`        | agents | `'lab'`      | Knowledge bases: upload documents, follow their indexing.                                                                                                                                                       |
| `memory`           | agents | `'lab'`      | What the assistant remembers: every note, filtered by what it applies to; add, edit, forget, review. Settings › Projects & data › Memory keeps the memory switch, a count and a link here, wherever this lives. |
| `evals`            | lab    | `'off'`      | Eval suites: run one, read every case's result (was the Lab's Test view).                                                                                                                                       |
| `experiments`      | lab    | `'off'`      | Experiments: status, rollout, owner, and the switch that serves them (was the Lab's Manage view).                                                                                                               |
| `traces`           | lab    | `'off'`      | Traces: latency over the day, recent requests with search and filters (was the Lab's Investigate view).                                                                                                         |
| `platform`         | lab    | `'lab'`      | Dev and e2e builds only: remote flags with overrides, analytics events, tour reset.                                                                                                                             |
| `models`           | lab    | `'lab'`      | Models: the catalogue with capabilities, prices and tiers, and the ordered chain each job walks.                                                                                                                |
| `accounts`         | lab    | `'lab'`      | AI accounts: the organisation's keys, the pools that say who pays for which work, usage and the per-account report.                                                                                             |
| `myAccounts`       | lab    | `'settings'` | My AI accounts: a person's own keys and the pool that decides which work they pay for.                                                                                                                          |
| `myClaudeAccounts` | lab    | `'settings'` | Claude Code accounts: a person's own Claude subscriptions and which one each project's Claude Code runs as.                                                                                                     |
| `myHarnesses`      | lab    | `'settings'` | Harnesses: every agent a chat can run on (this app's, Claude Code, OpenCode, Codex), its status on this machine, its accounts and their sign-in.                                                                |
| `spend`            | lab    | `'tab'`      | Spending: what the AI costs by project, system (the coding agent, the router, the auto reviewer…), model and account, as charts and tables, with limits on any of them.                                         |

<!-- /GENERATED -->
