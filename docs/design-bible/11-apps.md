# 11 Apps: safe patterns

Apps are small tools people and the assistant make inside the product: a habit tracker, a quote calculator, a poll.
They live in the Apps tab and in the chat (an `app` part opens the app beside the conversation). The template ships
the framework, not apps. This chapter says what an app may do, how it looks and reads, and what keeps it safe. The
parts are in [08 Components › Apps](08-components.md#apps); the backend's side is
[connect-app-hosting](../recipes/connect-app-hosting.md); a new block is
[add-a-block-type](../recipes/add-a-block-type.md).

## Block apps or code apps

| Kind               | What it is                                                                                      | When                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Blocks (default)   | A document of preset blocks over the app's own collections and number variables (`AppDocument`) | Almost always: forms, lists, tables, charts, figures, calculators                        |
| Code (`apps.code`) | The app's own HTML and scripts in a sandboxed frame on a separate origin                        | Only what blocks cannot do (a timer, a canvas game), with a user-content origin deployed |

- SHOULD make a block app. It cannot run code, it is always on-brand and accessible, and the model writes it reliably.
  [review]
- MUST NOT turn on `apps.code` without a user-content origin (`APPS_ORIGIN`): a production build cannot run code apps
  without one, and the off state is the safe default. [test: tests/unit/api/app-csp.test.ts]

## Block apps

- **Only through the library.** Every block renders through the block registry (`APP_BLOCKS`), and every renderer is a
  library component built from library parts. A team changes how a type looks with its own registry, never with
  styles. [review]
- **Text in a document is data.** Titles, labels and paragraphs are shown as-is, never as markup (no HTML, no
  markdown in a text block). Where a library prop takes catalog text, the renderer passes it through the catalog's
  data template. [test: packages/ui/src/Apps/AppTextBlock/AppTextBlock.test.tsx]
- **Four states per data-bound block.** A table, list, chart or aggregate figure renders its collection through
  `StateView`: loading, error with Retry, empty, populated. A calculation needs no data and never waits.
  [test: packages/ui/src/Apps/AppTableBlock/AppTableBlock.test.tsx]
- **Forms follow the form pattern** ([10 Patterns › Forms](10-patterns.md#forms-and-validation)): validate on submit,
  one message in the field and the summary, a refusal (a quota, the network) above the fields, "Added" announced,
  then a fresh form. [test: packages/ui/src/Apps/AppFormBlock/AppFormBlock.test.tsx]
- **Destructive actions ask first:** deleting a record and clearing a collection open a danger confirmation naming
  what goes. Nothing else in an app asks. [test: packages/ui/src/Apps/AppButtonBlock/AppButtonBlock.test.tsx]
- **Read-only means disabled, not hidden.** In an app the person cannot change, forms and add buttons show but are
  disabled; Delete actions are absent. [test: packages/ui/src/Apps/AppFormBlock/AppFormBlock.test.tsx]
- **Calculations are arithmetic only.** An expression is numbers, the app's variable ids, `+ - * / %`, comparisons and
  `min`, `max`, `round`, `floor`, `ceil`, `abs`, `if`, parsed by `parseAppExpression` and evaluated over numbers.
  MUST NOT evaluate document text as code, ever (no `eval`, no function constructor). Division by zero and unknown names give 0.
  [test: tests/unit/api/app-document.test.ts]
- **Images** load through the media proxy like every remote picture (`Figure` over a blob: URL), with their
  description as alternative text. Only https addresses validate. [review]

## The builder

- **Every edit is one undo step** (`useAppHistory`); Undo and Redo are in the builder's toolbar. The caller saves:
  Save sends the document with the version it was made from. [test: packages/ui/src/Apps/AppBuilder/AppBuilder.test.tsx]
- **It validates as you go.** The status says "Ready" or how many problems there are; each problem shows on its
  property in the catalog's words (`ui.apps.issues.*`, never the model-facing message) and in a list that selects
  its block. An invalid app is not saved. [test: packages/ui/src/Apps/AppBuilder/AppBuilder.test.tsx]
- Validation runs on the main thread, against the coding standard's "parse in workers": it is cheap and bounded
  (`APP_LIMITS` caps blocks, depth and text), the person needs the answer on every keystroke, and it never touches
  the markdown or schema libraries the worker rule is about. Keep it that way: no unbounded work in the validator.
  [review]
- **The preview is not saved.** What is added in the preview stays in memory (`useAppPreviewData`), and the preview
  says so. [review]
- **The JSON view applies only a valid app.** Text that is not JSON, or not a valid app, is refused with the reason;
  the document stays as it was. [test: packages/ui/src/Apps/AppJsonEditor/AppJsonEditor.test.tsx]

## Sharing and versions

- **Sharing is a link** (capability `apps.publishing`): `ShareDialog` turns "Anyone with the link" on and off, shows
  the link to copy, and says what link holders may do (use the app and add to it, not change it). Turning it off
  revokes the link at once. [test: packages/ui/src/ShareDialog/ShareDialog.test.tsx]
- **Restore asks first and adds a version:** the old document becomes the newest version; nothing is rewritten, so a
  restore can itself be undone by restoring again. [review]
- **Show how full an app is** to its owner (records per collection, data) with `Meter`s; a refusal at a quota uses the
  catalog's `quota_exceeded` text. [review]

## Code apps

- **Off by default** (`apps.code`). Off, code apps are not listed, not offered in "New app", and one opened by its
  address says it cannot run here; no frame and no bridge request exist. [test: packages/ui/src/Apps/AppView/AppView.test.tsx]
- **The sandbox:** `AppCodeFrame` frames the app with `sandbox="allow-scripts"` and nothing else (no same-origin, no
  top navigation, no popups, no forms, no modals): an opaque origin with no storage, cookies or DOM of the app. The
  frame's own CSP allows no network at all (`connect-src 'none'`); the bridge is its only way out.
  [test: packages/ui/src/Apps/AppCodeFrame/AppCodeFrame.browser.test.tsx]
- **The bridge validates every message:** only from the app's own frame, only on its channel, every field checked,
  a cap on requests in flight, and each request checked against the permissions the app declared (storage, ask the
  assistant, fetch through the proxy to listed https origins) BEFORE anything runs. Refusals are opaque codes
  (`permission_denied`, `invalid`, `busy`, `failed`), never the host's error text.
  [test: packages/ui/src/Apps/AppCodeFrame/protocol.test.ts]
- MUST NOT add a sandbox token, relax the frame's CSP, or let the bridge reach anything but the app's own data and the
  three permissions. A new capability for code apps is a new permission, declared in the document, checked by the
  bridge and again by the server. [review]

## Apps in the chat

- **A reply that makes or changes an app** carries an `app` part, drawn as an `AppCard` (Open, and "Open in Apps" when
  that tab ships) under the reply's words (capability `apps.inChat`). [test: tests/unit/features/chat/one-chat-apps.test.tsx]
- **The app opens beside the conversation,** in the canvas's place: a `SidePanel` in the `SplitPane` on expanded, a
  `Sheet` elsewhere, its state in the URL (`?canvasApp=<id>`). One panel at a time: opening an app closes a
  document, and the reverse. The app runs live, its data saved like in the Apps tab. [review]
- **A failed tool call is shown, not hidden.** When the model's first `create_app` call is refused, its tool card
  shows the failure, the next one the repaired call, then the app's card: the person sees what happened.
  [test: tests/unit/features/chat/app-replies.test.ts]
