# Write help articles and changelog entries

The help center, feedback and What's new are the capability group `help` in `config/capabilities.ts`. The app
code lives in `src/app/help`, the visuals in the library (`HelpSearch`, `HelpCategoryList`, `HelpArticleList`,
`HelpArticle`, `HelpButton`, `FeedbackForm`, `DiagnosticsPreview`, `ChangelogList`, `ChangelogEntry`,
`UnreadDot`), the settings in `config/help.ts` and the content in two places: `help/` (articles) and
`CHANGELOG.md` (release notes).

A team that serves help from the backend (`HELP_SOURCE` set to `remote`) can use `server/features/help/`: it serves the `help/` folder and `CHANGELOG.md` and stores feedback (`pnpm check:backend --url <the engine> --token <launch token> --area help`, [backend overview › Help and feedback](../backend/README.md#help-and-feedback)).

| Switch                    | What it adds                                                                 |
| ------------------------- | ---------------------------------------------------------------------------- |
| `help.center`             | The "?" in every page header and the help panel (`?help`, `?help=<article>`) |
| `help.contextual`         | The "?" opens the article about the page on screen                           |
| `help.feedback`           | Send feedback (`?feedback`), `POST /v1/feedback`                             |
| `help.feedbackScreenshot` | Screenshots on feedback, through the uploads API                             |
| `help.whatsNew`           | What's new (`?whatsNew`), its unread dot, the opening once after an update   |

## Write a help article

1. Add a markdown file to `help/`. Its name is the article's id (`help/export-a-conversation.md` is
   `export-a-conversation`: lower-case letters, digits and hyphens).
2. Start it with front matter, one `key: value` per line (lists are comma-separated):

   ```md
   ---
   title: Export a conversation
   summary: Save a conversation as markdown or PDF.
   category: chat
   keywords: export, download, save, pdf, markdown
   features: chat
   related: start-a-conversation
   updated: 2026-10-17
   order: 3
   ---

   Open the conversation, then choose **Export**…
   ```

   - `title`, `summary` and `category` are required. `category` is one of `HELP_CATEGORIES`
     (`src/app/help/categories.ts`); a new topic is an entry there plus its copy in `src/copy/en/help.ts`
     (`help.categories.<id>`).
   - `features`: the feature ids (`config/features.ts`) the article is about. The "?" on their pages offers it, and
     the article is hidden while none of them ships, so `pnpm feature:remove <id>` leaves no dead help behind
     (delete the file too, to keep the folder tidy).
   - `related`: other article ids, listed under the article. `order` sorts the topic (default 100).

3. Write the body in markdown, in the voice of [02 Voice and copy](../design-bible/02-voice-and-copy.md): plain,
   calm, the next step first. Write `{appName}` for the product's name (the brand audit refuses the literal name).
   Headings start at `##`. No raw HTML: the body goes through the app's markdown pipeline (sanitised).
4. To make the article the one a page's "?" opens first, add its id to the feature manifest's `help` list
   (`src/features/chat/feature.ts` has one).

## Record a release note

What's new reads `CHANGELOG.md`, which `pnpm release:version` writes from the `.changes/` fragments (see
[cut-a-release](cut-a-release.md)). So a release note is a change fragment:

```sh
pnpm change minor "Pick a theme in Settings › Appearance."
```

Each release is `## <version> — <date>`, then `### New features` / `### Fixes and improvements` with one `- item`
per line. To show a picture, put one `![What it shows](whats-new/1.4.0.png)` line in the release's section by hand
after `pnpm release:version` (the path is relative to `public/`; keep it small, and write real alt text). Released
sections are never rewritten.

What's new lists the newest releases (`WHATS_NEW.maxReleases`) and marks the ones newer than the last read on the
device. After an update it opens by itself once (`WHATS_NEW.autoOpen`), but never under the app's intro or a tour:
while one shows or is due (`src/app/tours/tour-due.ts`) it waits, and opens once the tour has ended or been skipped
(tours in turn wait while What's new is open). Closing it (Escape too) or **Mark all as read** marks them read. A new
install starts with everything read. In a build with people (`code.localMode`) the last read is each person's, in
their account (`GET`/`PATCH /v1/settings/whats-new`, `src/app/help/whats-new-account.ts`): each person sees an
update's notes once, on whichever device they open first. An account with nothing yet takes up what the device held
before, and the device keeps a copy of each person's for when the account can't be read.

## Contact support and the backends

- **Contact support** is `SUPPORT_CONTACT` in `config/help.ts`: the feedback form preset to "Something else"
  (default), an email address, a support page, or none.
- **Articles from a CMS:** set `HELP_SOURCE.articles` to `remote` and serve the contract
  ([api-contract › Help](../api-contract.md#help-feedback-and-release-notes)): `GET /v1/help/articles?locale=` answers
  every article's metadata (the front matter fields above, no bodies), `GET /v1/help/articles/:articleId` one
  article with its markdown `body` (`not_found` for an unknown id). The local files stay the fallback when the
  server cannot answer. Keep the ids stable (links and feature manifests name them).
- **Release notes from the server:** `HELP_SOURCE.changelog = 'remote'` and `GET /v1/changelog?locale=` (pictures
  as `https:` URLs, loaded through the media proxy).
- **Feedback** (`POST /v1/feedback`), the backend checklist:
  1. validate the body (`feedbackRequestSchema` in `src/api/worker/http/help.ts`): a category, 1–5000 characters,
     at most five attachment ids that belong to the sender;
  2. store or forward it (a support inbox, an issue tracker), with the sender's account, never the message in logs;
  3. treat `diagnostics` as already scrubbed but still personal data: keep it with the message, under the same
     retention as support tickets;
  4. answer a `FeedbackReceipt` (`id`, `receivedAt`).
- `pnpm check:backend --url … --writes` probes all four endpoints (`scripts/check-backend/probes/help.ts`).

## Remove help

- Turn a part off: its switch in `config/capabilities.ts` (the off-state tests are `tests/unit/help/help-off.test.tsx`).
- Remove it for good: delete `src/app/help`, `help/`, `config/help.ts`, `src/copy/en/help.ts` (and its line in
  `src/copy/en/index.ts`), the `help` mounts in `src/app/shell/essentials.tsx`, `src/app/shell/ShellHeader.tsx`,
  `src/app/shell/settings-sections.ts` and the palette actions in
  `src/app/shell/command-palette/CommandPaletteDialog.tsx`, the manifest `help` field and its uses, the contract
  (`src/api/contract/help.ts` with its http, mock and probe fragments, then `pnpm contract:openapi`),
  `tests/unit/help`, `tests/e2e/shell/help.spec.ts`, then the switch group. The library's Help parts can stay or
  go with `pnpm component:remove <Name>`.

## Tests to add

- A new article: nothing to write — `tests/unit/help/content.test.ts` checks every file (valid front matter, a known
  topic, existing features and related articles, no literal app name).
- A change to the formats: `tests/unit/help/content.test.ts`; to What's new's read state:
  `tests/unit/help/whats-new.test.ts`; to the panel or the forms: `tests/unit/help/help-center.test.tsx`,
  `tests/unit/help/feedback.test.tsx` and `tests/e2e/shell/help.spec.ts`.

**Done when:** `pnpm verify` is green.
