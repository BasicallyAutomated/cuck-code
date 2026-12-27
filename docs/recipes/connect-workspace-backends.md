# Connect files and messages

What a real backend does behind the workspace contracts, beyond answering their shapes: the files drive
(`src/api/contract/files.ts`) and messenger mode (`src/api/contract/messaging.ts`). Each section is a checklist for
one contract; the general ones still apply ([connect-a-real-backend](connect-a-real-backend.md),
[verify-your-backend](verify-your-backend.md)).

The engine (`server/`) serves the files drive; `pnpm check:backend --url <the engine> --token <launch token>
--area files` shows what it answers.

## Files

- [ ] **Storage**: a file is a finished upload (an `Attachment` from the uploads contract) filed into a folder.
      `createFile` keeps the attachment referenced, so it is never collected while the entry exists; deleting the
      entry drops the reference and the bytes are collected later. Per-organisation storage quotas are counted at
      upload time and answer `quota_exceeded`.
- [ ] **Scope**: the drive belongs to the organisation: every member lists it, every entry keeps its `ownerId` and
      the owner's name. Decide who may rename and delete (the owner, or a permission) and answer `forbidden` to
      everyone else.
- [ ] **Names**: unique within a folder (`conflict`), never blank (`validation`), stored as given (they are data).
- [ ] **Folders**: `parentId` must name a folder in the same organisation (`not_found` otherwise). Deleting a folder
      deletes everything inside it in one transaction. The contract has no move; a backend that adds one refuses to
      put a folder inside itself or one of its descendants. `itemCount` counts direct children; `getFile` answers the `ancestors` from the top level down.
- [ ] **Listings**: folders first, then by `sort` (`name` A → Z, `updated` newest first, `size` largest first), then
      id, paged by keyset in the collection's ascending order. `q` searches names across every folder (and ignores
      `folderId`); `ownerId` and `flat` list files only, across every folder.
- [ ] **Serving**: `url` is null while the upload is still processing; images carry `width` and `height`. Scan
      uploads for malware before a link is served, and serve the bytes from signed, expiring links.
- [ ] **Trash**: the contract deletes at once. A trash with a retention period is a server choice: hide the entries
      from every listing as soon as `deleteFile` answers.

## Direct and group messages

The reference backend's version is `server/features/chat/messenger.ts`.

- [ ] **Membership**: every endpoint checks that the requester is a participant of the conversation (`not_found`
      otherwise). `listParticipants` pages by display name (the assistant included); `listContacts` answers the
      people the user can start a conversation with, A → Z by the same rule as the directory, the user excluded.
- [ ] **Posts**: `postMessage` is idempotent on `clientMessageId` (a retry answers the stored message); content may
      be empty only with attachments; posts to one conversation are serialised so positions never collide. A thread
      reply (`threadId`) stays out of the timeline and updates its root's `thread` summary.
- [ ] **Edits, deletes and reactions**: only the author edits (and the answer carries `editedAt`); the author deletes,
      leaving a tombstone with `deletedAt`; a reaction is one emoji (a single grapheme cluster), one per person per
      emoji, and every answer is the full new summary.
- [ ] **Fan-out**: publish `message.created`, `message.updated`, `message.deleted`, `reaction`, `read`, `delivered`
      and `conversation.updated` to the other participants (per viewer where a field differs, such as whether they
      reacted); `typing` is relayed, not stored.
- [ ] **Read and delivered state**: markers only move forward; delivered is never behind read; posting marks the
      author's own message read and delivered; `markConversationRead` clears the unread count.
- [ ] **Voice messages**: `fetchAudio` answers the attachment's bytes with one of the `AUDIO_TYPES`, never JSON.
- [ ] **Presence and mentions**: derive presence from connections (see the directory) and notify mentioned people.
      The reference backend does both: presence from connections, and a `mention` notification to each participant a new post @mentions (by their first-name handle).

## Tests to add

- Each contract's area of `pnpm check:backend` passes against the backend (`--area files`, `--area directory`,
  `--area calendar`, `--area messaging`).
- The backend's own tests for each rule above that the contract cannot show: who may see whom, recurrence edits,
  idempotent posts, markers that never move back.

**Done when:** `pnpm verify` is green, every checklist item is ticked, and `pnpm check:backend --area all` against
the backend shows no failures for these areas.
