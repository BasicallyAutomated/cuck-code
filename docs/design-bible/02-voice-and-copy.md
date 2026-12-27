# 02 Voice and copy

Every word the app shows or announces lives in the typed copy catalog, `src/copy/en/*.ts`, and is read with `t()`
(or `useCopy()` in components). The rules below come from that catalog: follow what it already does.

## The mechanics (hard rules)

- MUST NOT write user-visible text as a literal in `packages/ui/src`, `src/features`, `src/app`, `src/theme` or
  `src/platform`. [lint: local/no-literal-ui-text]
- Text props of library components are typed `CopyText`, which only `t()` produces. A literal string fails
  typecheck even when lint misses it. [typecheck]
- MUST NOT type the product's name. Write the `{appName}` placeholder, which `t()` fills from the brand file.
  [brand:check]
- MUST NOT render an API error's `message`. Render the catalog text for its code (`errors.code.*`); `ErrorState`
  does this for you. [review]
- Server data (conversation titles, chart labels, widget titles) is data, not copy. Render it as given; never put
  it in the catalog. [review]

## Voice and tone

The voice is a calm, capable companion: warm, plain, unhurried. It speaks to "you" and rarely says "we".

| Quality       | Means                                                     | Example from the catalog                           |
| ------------- | --------------------------------------------------------- | -------------------------------------------------- |
| Calm          | No alarm, no blame, no exclamation marks                  | "The request took too long. Try again."            |
| Plain         | Everyday words, short sentences, no jargon or error codes | "You appear to be offline. Check your connection…" |
| Warm, lightly | One plain, friendly line where it costs nothing           | "What are we working on today?"                    |
| Helpful       | Always the next step                                      | "Start a new chat to see it here."                 |

- SHOULD keep any warmth to welcome screens, empty states and the streaming label (no bird or flight imagery).
  Errors, settings, buttons and labels stay literal. [review]
- MUST NOT be cute in errors or destructive confirmations. [review]
- SHOULD say "you" and "your" ("Your documents will show up here"). Use "we" only in the welcome title. [review]

## Capitalisation and punctuation

| Rule                                                                                            | Enforced |
| ----------------------------------------------------------------------------------------------- | -------- |
| **Sentence case** everywhere: titles, buttons, tabs, labels ("Load earlier messages").          | [review] |
| Proper nouns keep their capitals ("Enter", "Command", the app name through `{appName}`).        | [review] |
| **No full stop** after titles, labels, buttons, tab names or toasts' titles.                    | [review] |
| **Full stop** after every sentence in descriptions, help text, errors and empty-state text.     | [review] |
| The **typographic apostrophe** `’`, never `'` ("Couldn’t", "You’ve").                           | [review] |
| The **ellipsis character** `…` (one character), never three dots.                               | [review] |
| `…` only for progress ("Loading conversation…") or an open prompt ("Say what’s on your mind…"). | [review] |
| **En dash** with spaces between a page and the app name ("{page} – {appName}").                 | [review] |
| **Middle dot** `·` as a visual separator, kept in its own key (`chat.composer.hintSeparator`).  | [review] |
| No exclamation marks. No emoji in UI copy.                                                      | [review] |
| Numbers as numerals ("3 members"), formatted by the helpers below.                              | [review] |

## Formulas

### Buttons and actions

- **Verb first, then the object:** "Send message", "Copy code", "Run suite", "Load more".
- **Generic verbs only where the context is unambiguous:** "Retry", "Reload", "Close".
- **Toggles name the action:** "Toggle sidebar". Paired states get one key each ("Show results" / "Hide
  results"; `Disclosure` takes `showLabel` and `hideLabel`).
- **Icon-only buttons need the same verb + object label.** It becomes the accessible name and the tooltip
  ("Copy message", "Dismiss notification"). [typecheck]
- **Navigation names are nouns:** "Dashboard", "Chat", "Documents", "People".

### Errors: what happened, then what to do

| Part           | Formula                          | Catalog example                                                 |
| -------------- | -------------------------------- | --------------------------------------------------------------- |
| Section title  | "Couldn’t <verb> <object>"       | `documents.errorTitle`: "Couldn’t load your documents"          |
| Cause + remedy | "<What happened>. <What to do>." | `errors.code.rate_limited`: "Too many requests. Wait a moment…" |
| Failed action  | "Couldn’t <verb> <object>"       | `chat.message.copyFailed`: "Couldn’t copy the message"          |
| Not saved      | "Your change wasn’t saved"       | `settings.account.saveFailed`                                   |

- MUST say what happened in the user's terms, never as a code or an exception name. [review]
- SHOULD give the next step when there is one ("Try again", "Sign in again"). The retry button itself is
  `errors.retry` ("Try again"). [review]
- MUST NOT blame the user ("You entered an invalid…"). Prefer "Some of the information isn’t valid." [review]

### Empty states

| Part        | Formula                                                   | Catalog example                            |
| ----------- | --------------------------------------------------------- | ------------------------------------------ |
| Title       | "No <things> yet", or "Your <place> is empty"             | "No conversations yet", "No documents yet" |
| Description | One or two sentences: how to fill it, or what will appear | "Start a new chat to see it here."         |
| Action      | Optional: a `Button` with the formula above               | (passed as `EmptyState` `action`)          |

- Keys are `<feature>.empty.title` and `<feature>.empty.description`. [review]
- A filter with no results is not "empty": say so ("No traces match", "Try another search or status."). [review]

### Loading, progress and announcements

- **Loading labels:** "Loading <thing>…" (`chat.thread.loading`). Section names in StateView announce as
  "Loading {section}" (`states.loadingSection`).
- **Streaming:** "Writing…" (`chat.message.streaming`) beside the `SwellIndicator`.
- **Announcements** state the outcome in a short sentence with no ellipsis: "Response complete", "Message
  copied", "Loaded 20 earlier messages".

### Confirmations

- **Success feedback is a short past-tense statement:** "Message copied", "Copied". It goes in a toast or an
  announcement, and never needs a dialog.
- **A destructive confirmation dialog** (`ConfirmDialog` (planned)):
  - its title asks the question with the object ("Delete this conversation?");
  - its body says what is lost ("This can’t be undone.");
  - the confirm button repeats the verb ("Delete"), never "OK" or "Yes";
  - the cancel button reads "Cancel". [review]

## Numbers, dates and lists

- MUST format every number, date and list through the locale-aware helpers. Never call `toFixed`, never build a
  date string by hand, never join with `", "`. [review]

| Need                                                        | Use                                  | Where                             |
| ----------------------------------------------------------- | ------------------------------------ | --------------------------------- |
| A count inside copy ("{count} members")                     | `formatCount()`                      | `src/app/shell/format.ts`         |
| A date from the contract (ISO-8601)                         | `formatDate()`                       | `src/app/shell/format.ts`         |
| A list of names ("A, B and C")                              | `formatList()`                       | `src/app/shell/format.ts`         |
| A figure in a chart or tile (number, %, currency, duration) | `formatValue()` with a `ValueFormat` | `packages/ui/src/Chart/format.ts` |
| Which plural form a count takes                             | `pluralForm()`                       | `src/app/shell/format.ts`         |

- All of them use `LOCALE`, which comes from `app.locale` in the brand file. A feature that needs another format
  (a date range, a relative time) adds a small formatter in its own `format.ts` built on `Intl`, like
  `packages/ui/src/Widget/format.ts` (time-bucket labels). [review]

## Copy keys

Derived from the existing catalog:

- **One module per owner.** A module is a feature id (`chat`, `documents`, `lab`) or a shared area (`ui` for the
  library, `shell`, `states`, `errors`). The file is `src/copy/en/<owner>.ts` and is registered in
  `src/copy/en/index.ts`. A feature's copy MUST live in its own module. [review]
- **Dot paths, camelCase segments**, grouped by the area of the screen: `chat.composer.placeholder`,
  `lab.investigate.search.label`. [typecheck]
- **Leaf names say the role,** reusing these where they fit:

  | Leaf                               | For                                                     |
  | ---------------------------------- | ------------------------------------------------------- |
  | `title`                            | A heading, dialog or section title                      |
  | `description`                      | The help text under a title or control                  |
  | `label`                            | A control's or region's visible label / accessible name |
  | `placeholder`                      | Example text inside an empty field                      |
  | `regionLabel`, `listLabel`         | The accessible name of a `StateView` region or a list   |
  | `errorTitle`                       | The `StateView` `errorTitle` of a section               |
  | `empty.title`, `empty.description` | The section's empty state                               |
  | `loading`, `failed`, `retry`       | Progress, failure and retry text of one thing           |
  | `one`, `other`                     | Plural forms (below)                                    |

- **Parameters are `{camelCase}` names** in the template (`'Opened {title}'`). The type of `t()` requires every
  parameter, and `{appName}` is always filled in. [typecheck]
- **A comment above a key** explains where it shows or what it is read as, when that is not obvious
  (`/** Accessible name of the message feed. */`). [review]
- MUST NOT reuse a key for a different meaning because the English happens to match. Two places = two keys, so a
  translation can differ. [review]

## Plurals

The catalog stores the `one` and `other` forms side by side, and code picks one with `pluralForm()`:

```ts
// src/copy/en/documents.ts
count: { one: '{count} document', other: '{count} documents' },

// in the component
pluralForm(count) === 'one'
  ? t('documents.count.one', { count: formatCount(count) })
  : t('documents.count.other', { count: formatCount(count) });
```

- MUST put every count-dependent string in a `{ one, other }` pair. Never add an "s" in code. [review]
- Pass the count through `formatCount()` so it gets locale digits and grouping. [review]

## Never concatenate

- MUST NOT build a sentence from pieces (`t('a') + ' ' + name`, or template strings around `t()`). Word order
  differs between languages. Put the whole sentence in one template with parameters. [review]
- Separators and joiners that are drawn between items are their own keys (`settings.appearance.zoom.separator`,
  `ui.kbd.separator`) or come from `formatList()`. [review]
- Visible text and its accessible name come from the same key, unless the accessible name must add context: then
  write a second key that holds the whole phrase (`shell.account.openNamed`: "{name}: profile and settings").
  [review]

## Adding a locale

Today the app ships one catalog (`src/copy/en`) and `t()` reads it. `app.locale` in the brand file sets
`<html lang dir>` (right-to-left scripts get `dir="rtl"`) and the locale of every `Intl` helper.

- **The catalog type is the contract.** `Catalog` is `typeof en`, so a translated catalog MUST have exactly the
  same keys and the same `{parameters}` in every template. [typecheck]
- **Layout already mirrors.** Logical CSS and the directional icons do this
  (`local/logical-css`; `DIRECTIONAL_ICONS`). [stylelint: local/logical-css]
- **Selecting a catalog at run time is not built yet.** That includes a locale switch, a second module folder and
  more plural forms than `one`/`other`. The steps a team takes are in
  [add-copy-and-a-locale](../recipes/add-copy-and-a-locale.md#add-a-second-language).
- **Until then, keep keys stable** and never put grammar in code, so the switch stays mechanical.
