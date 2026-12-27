# Remove messenger mode

Messenger mode is the `messaging` group in `config/capabilities.ts`: direct, group and channel conversations beside
the assistant ones, in the same chat (one timeline, one composer). To **switch it off**, set
`CAPABILITIES.messaging.enabled` to `false`: the chat is then exactly the assistant chat (the list asks for
`kind: 'assistant'` only, nothing subscribes to realtime for it, no messenger endpoint is called), and
`tests/unit/features/chat/messaging-off.test.tsx` proves it. Switch off one part only (typing, presence, reactions,
threads, read receipts, mentions, voice messages) with its own switch.

To **delete it for good** (an assistant-only app), remove the code below, then let the compiler point at what is
left. Do it in one commit.

## Steps

0. **Calls first.** Calls live in messenger conversations: remove them as
   [connect-media-backends › Remove a piece](connect-media-backends.md#remove-a-piece) says.
1. **The feature code.** Delete `src/features/chat/messenger/`. Then remove its hooks into the chat:
   - `src/features/chat/state/runtime.ts`: the `messenger` member (`MessengerRuntime`) and its `dispose`;
   - `src/features/chat/ChatPage.tsx`: the `useLive` and `useOpenDirectConversation` choices (`useMessengerLive`,
     `useOpenDirect` or their `inert.ts` stand-ins) and the `opening` view, the compact list's New message button and
     `NewMessageDialog`;
   - `src/features/chat/ConversationView.tsx`: the `useMessenger` choice (`useConversationMessenger` or
     `useInertConversationMessenger`) and every `messengerActive` branch (the
     SplitPane host, the empty state, the typing line, the header actions), and `messengerKeys` in
     `useListedSummary`;
   - `src/features/chat/timeline/ChatTimeline.tsx`: the `messenger` prop, the messenger item part, the `order` and
     `someone` context fields and the `messenger` row actions; `src/features/chat/timeline/row-context.ts`:
     `MessengerRowActions`;
   - `src/features/chat/composer/Composer.tsx`: `ComposerMessenger` (mentions, voice, the reply preview, typing);
   - `src/features/chat/sidebar/ConversationList.tsx`: the `messaging` prop, the messenger sections query,
     `sectioned` and `ConversationMark`; `src/features/chat/sidebar/ConversationSidebar.tsx`: New message;
     `src/features/chat/sidebar/conversation-actions.tsx`: the messenger list's refresh;
   - `src/features/chat/chat.module.css`: `.split-host`, `.in-split`, `.messenger-empty`, `.opening`.
2. **The API fragment.** Delete `src/api/contract/messaging.ts`, `src/api/worker/http/messaging.ts`,
   `src/api/worker/mock/messaging.ts`, `src/api/worker/mock/messenger-state.ts`, `src/api/worker/mock/messenger-sim.ts`
   and `src/mocks/messaging.mock.ts`, then their one line each in `src/api/contract/endpoints.ts`,
   `src/api/contract/index.ts`, `src/api/worker/http-backend.ts`, `src/api/worker/mock-backend.ts` (the handlers and
   the `messenger` context member) and `src/mocks/index.ts` (the endpoints, the `messaging` dataset member and the
   `createChatMocks` argument). In `src/api/worker/mock/chat-store.ts` drop the authored threads; in
   `src/api/worker/mock/chat.ts` the open-or-create of direct conversations. Run `pnpm contract:openapi`.
3. **Contract details it added** (keep them if your backend has them): `kind` in `ConversationListQuery`,
   `Message.deletedAt`, `Attachment.durationMs` and `Attachment.waveform`, the `delivered` realtime event, and the
   `simulateConnection` dev hook (`src/api/protocol.ts`, `src/api/facade.ts`, `src/api/index.ts`,
   `src/api/worker/handlers.ts`, both backends, `src/dev/types.ts`).
4. **Platform and policy.** `voiceRecorder` in `src/platform/types.ts`, `src/platform/web-voice.ts` and its line in
   `src/platform/web.ts`; the microphone line in `config/csp.ts` goes back to `microphone=()`.
5. **Copy and tests.** The `chat.messenger` subtree of `src/copy/en/chat.ts`; `tests/unit/features/messaging/`,
   `tests/unit/features/chat/messenger.test.tsx`, `messenger-outbox.test.ts`, `messenger-reducers.test.ts` and
   `messaging-off.test.tsx`, `tests/unit/platform/web-voice.test.ts` and `tests/e2e/chat/messenger.spec.ts`; the
   messenger branch in `tests/e2e/shell/sidebar.spec.ts`.
6. **The switch.** Delete the `messaging` group from `config/capabilities.ts`, and its rows in
   `docs/api-contract.md` and `docs/architecture/chat-composer-and-modes.md`.

## Tests to add

None: the assistant chat's own tests cover what stays. Run them all.

**Done when:** `pnpm verify` is green.
