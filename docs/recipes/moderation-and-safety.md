# Moderation and safety

Report, block and mute, the moderation queue in the admin console, and the assistant's flagged replies: what the
template builds, what each switch does, and what the backend must do. The app shows; **the backend decides and
enforces everything** (a hidden button is not a policy).

| Piece                                                 | Switch (`config/capabilities.ts`) | Where                                                           |
| ----------------------------------------------------- | --------------------------------- | --------------------------------------------------------------- |
| Report a message, a reply, a person, an app or a file | `moderation.report`               | `src/app/moderation/ReportFlow.tsx`, Settings › Your reports    |
| Block a person, mute a conversation or a person       | `moderation.blockMute`            | `src/features/chat/moderation.tsx`, Settings › Blocked people   |
| The moderation queue (permission `moderation.review`) | `moderation.queue`                | `src/features/admin/ModerationSection.tsx` (Admin › Moderation) | <!-- feature: admin --> |
| Flagged assistant replies (`Message.safety`)          | `moderation.outputSafety`         | `src/app/chat-surface/FlaggedReply.tsx` (the one chat's rows)   |

The reason categories, their default severity, the review deadlines, the suspension lengths and the moderation
contact are one registry: `config/moderation.ts`. The words are `moderation.*` in the copy catalog; the visuals are
the library's moderation parts (`packages/ui/src/Moderation`, the gallery's Moderation section).

## Steps

1. **Set the contact.** Replace `MODERATION_CONTACT` (an address the team reads, and the community guidelines'
   https URL) in `config/moderation.ts`. App stores ask for it; the report dialog shows it.
2. **Review the reasons.** Add, remove or reorder `REPORT_REASONS` (each needs its `moderation.reasons.<id>` words;
   typecheck lists a missing one) and keep the backend's list the same. `targets` says which kinds a reason applies to;
   `detailsRequired` makes the details field required.
3. **Set the deadlines.** `REVIEW_DEADLINE_HOURS` per severity is what the queue's age shows (due soon in the last
   half, overdue after). Your backend's `dueAt` should follow the same rule.
4. **Give moderators the permission.** `moderation.review` (`PERMISSIONS`, src/api/contract/orgs.ts) gates the queue;
   owners and admins have it by default. The server checks it on every queue request.
5. **Connect the backend** (the checklist below), then try it: report a message in the chat, open Admin ›
   Moderation, act on the case, and see the reporter's Settings › Your reports change.

## Backend checklist

- [ ] **Reports** (`createReport`, `listMyReports`): validate the reason against the same registry and the target
      kind; keep the reporter private from the reported person; one report per reporter and target (a second one
      updates it); open a case per target or add to its open one; with `alsoBlock`, block the target or the
      message's author too.
- [ ] **Cases** (`listModerationCases`, `getModerationCase`): group reports by target; severity = the most severe
      reason's, raised by your own signals (repeat offenders, many reporters); `dueAt` from the deadline table; the
      context around a reported message (a few messages before and after, as moderators see them, even if deleted
      since); the subject's earlier cases; each reporter's record (reports, upheld) to spot bad-faith reporting.
- [ ] **Actions** (`actOnModerationCases`): apply them for real — remove the content for everyone, send the warning,
      suspend for `days` (sign-in refused until then), ban; escalate to a senior queue. Record each in the audit log
      (`moderation.*`) and tell each reporter the outcome (their report's `status` and `outcome`). Refuse an action on a
      closed case (`conflict`). Bulk actions are all-or-nothing.
- [ ] **Blocks and mutes** (`blockPerson`, `createMute`): a block stops the person's messages, direct conversations,
      mentions and notifications reaching the user, and their direct conversations leave the user's list
      (`listConversations`); the blocked person is not told. A mute stops notifications only (in-app, push, email).
- [ ] **Output classifier** (`Message.safety`): run a safety classifier on every finished assistant reply (and on
      the prompt, to refuse before generating). Map its verdict to `action`: `warn` (show under a banner), `blur`
      (behind "Show anyway"), `withhold` (send no content or parts at all; stop the stream and finish with the verdict
      on `message.completed`). Put the categories in `categories` (the registry's reason ids where they match). Log
      the verdict for review; let users report AI output (they can: Report reply).
- [ ] **Appeals**: let a person whose content was removed or who was suspended ask for a second review (an email to
      the contact, or a form); a different moderator decides; record the result. Say how in the warning itself.
- [ ] **Transparency**: publish the community guidelines (the contact's URL), what actions exist and how long they
      last; keep counts of reports, actions and appeals per period for a transparency report.
- [ ] **Legal obligations**: in the US, a provider that learns of apparent child sexual abuse material must report it
      to NCMEC's CyberTipline (18 U.S.C. § 2258A) and preserve it; the EU's DSA and the UK's Online Safety Act add
      notice-and-action, statement-of-reasons and reporting duties. Take legal advice; route `selfHarm` and `illegal`
      reports to a fast lane (their severity is `critical`).

## App-store checklist

What Apple's App Review Guideline 1.2 (user-generated content) and Google Play's User Generated Content policy ask,
and what the template provides:

| Asked for                                                                   | The template                                                                                                                                         |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| A way to report offensive content (Apple 1.2; Google: in-app reporting)     | Report on messages, replies, people, apps and files; the user's reports with their status                                                            |
| Timely responses to reports (Apple 1.2: "timely")                           | The queue's deadlines and age (`REVIEW_DEADLINE_HOURS`); your team's staffing is yours                                                               |
| The ability to block abusive users (Apple 1.2; Google: blocking)            | Block from a message or a direct conversation; Settings › Blocked people                                                                             |
| A method for filtering objectionable material (Apple 1.2)                   | `Message.safety` (classifier verdicts: warn, blur, withhold); your backend's filters                                                                 |
| Published contact information (Apple 1.2)                                   | `MODERATION_CONTACT`, shown in the report dialog                                                                                                     |
| Users agree to terms that forbid objectionable content (Apple 1.2, Google)  | The sign-up agreement and updated-terms screen (`privacy.legalAcceptance`); link the guidelines (`MODERATION_CONTACT.guidelinesUrl`) from your terms |
| Moderation of content and removal of users who break the rules (Google)     | Admin › Moderation: remove content, warn, suspend, ban, each in the audit log                                                                        |
| AI-generated content can be reported (Google's AI-generated content policy) | Report reply on every assistant reply and on its safety notice                                                                                       |

Terms acceptance at sign-up went with sign-up and the privacy group (L.11): the app has no accounts. A host that
adds sign-in collects the agreement there; make sure your terms forbid objectionable content and link the
guidelines.

## Before release

- [ ] `MODERATION_CONTACT` is real (not `example.com`).
- [ ] The guidelines page is published and says what is forbidden, what happens, and how to appeal.
- [ ] Someone is staffed to work the queue within the deadlines.

## Remove a piece

Turn a switch off and its UI and requests are gone (the off-state tests: tests/unit/moderation/moderation-off.test.tsx,
tests/unit/features/admin/capabilities-off.test.tsx). To delete the code for good:

- **`report`**: delete `src/app/moderation/ReportFlow.tsx` and `src/app/moderation/ReportsSection.tsx`, the Report
  items in `src/features/chat/moderation.tsx`, `src/features/chat/timeline/moderation-context.ts`, the apps viewer
  and the files menu, the `moderation-reports` settings entry, then `createReport` and `listMyReports`.
- **`blockMute`**: delete `src/app/moderation/BlockedPeopleSection.tsx`, the Block and Mute items in
  `src/features/chat/moderation.tsx`, `blocked` in the messenger row view and the conversation list's filter, the
  `silenced` check in `src/app/shell/notifications/system-notifications.ts`, then the block and mute endpoints.

<!-- feature: admin -->

- **`queue`**: delete `src/features/admin/ModerationSection.tsx` and `src/features/admin/use-moderation.ts`, the
  `moderation` admin section, then the three queue endpoints and the `moderation.review` permission.

<!-- /feature -->

- **`outputSafety`**: delete `src/app/chat-surface/FlaggedReply.tsx` and its branch in `ChatMessage.tsx`, the switch,
  then `Message.safety` from the contract (and `withSafety` from the mock).

All of it: the above, then `src/app/moderation/`, `config/moderation.ts`, the moderation contract fragments
(`src/api/contract/moderation.ts`, its http, mock and mock data), the probes (`scripts/check-backend/probes/moderation.ts`),
`src/copy/en/moderation.ts`, the library parts (`pnpm component:remove <Name>` for each in `packages/ui/src/Moderation`),
and the `moderation` group; `pnpm contract:openapi`.

## Tests to add

- A new reason: nothing (the registry drives the dialog, the queue's filter and the mock's validation; typecheck
  finds missing words).
- A new action: a `ModerationActionKind`, its audit action, its words, its row in the mock's tables, and a case in
  tests/unit/features/moderation/api.test.ts.
- A new place to report from: render `ReportFlow` with its target; add a case to tests/unit/moderation.

**Done when:** `pnpm verify` is green.
