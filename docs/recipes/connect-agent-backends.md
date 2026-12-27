# Connect the agent backends

The template ships the agent and tools UI (the Agents tab, the chat's agent controls, the Lab's Compare view) over a
typed contract and a mock: `src/api/contract/agents.ts`, its schemas in `src/api/worker/http/agents.ts`, the mock in
`src/api/worker/mock/agents.ts`. The backend owns the work behind it. This is its checklist; the endpoint table and
shapes are in [api-contract › Agents and tools](../api-contract.md#agents-and-tools).

## Steps

1. **Serve the endpoints** with the contract's shapes ([connect-a-real-backend](connect-a-real-backend.md) first:
   base URL, CSP, auth). `pnpm test` validates the mock data against the same zod schemas the client uses, so the mock
   answers are the fixtures to compare yours with.
2. **Connectors (MCP).** For each connector the backend is the MCP client:
   - speak MCP over Streamable HTTP (HTTP+SSE for older servers) to the `url` the user entered; refuse anything but
     `https` and private-network addresses (SSRF);
   - `oauth`: run the server's OAuth 2.1 flow (discovery, dynamic client registration where offered, PKCE) from
     `authorizeConnector`: answer the authorization URL, finish at your callback, keep the tokens server-side,
     refresh them, and set `status` to `connected`;
   - `api_key`: answer the URL of your own page where the user enters the key (never through this app); store it
     encrypted;
   - list the server’s tools (the MCP tools list request) on connect and on `refreshConnector`, keep the user's `permission` per
     tool across reconnects, map read-only annotations to `readOnly`, and set `status: 'error'` with `lastError` when
     the handshake or a call fails;
   - enforce the permissions in the agent loop: `deny` never offers the tool, `ask` pauses for the user's approval
     (the coding workspace's `permission_request` part is the place to show it), `allow` calls it;
   - honour the conversation context: only connectors `enabled` there are offered.
3. **Knowledge bases (RAG).**
   - `addKnowledgeDocument`: take the finished upload, extract text (PDF, Office, Markdown, HTML), split it into
     passages, embed them, store them with the document id; report `queued` → `indexing` (`progress`) → `ready`
     (`chunkCount`) or `failed` with an error code (`validation` for an unreadable file);
   - at answer time, for the knowledge bases the conversation has on (or its assistant has), retrieve the best
     passages, give them to the model, and send each source the reply relies on as a `citation` part (`title` the
     document name, `url` a link your media proxy can serve, `snippet` the passage); delete a document's passages
     with it.
4. **Background runs.** A queue and workers that run the agent loop outside the request: `startAgentRun` answers at
   once (`queued`), the worker updates `steps` and `progress`, writes the report into a new conversation
   (`result.conversationId`) and, at the end, adds a notification (`notification.created` on the realtime socket,
   `conversationId` set) so the notification center and the OS notification announce it. `cancelAgentRun` stops it
   cooperatively. Keep at most a few running per user (`rate_limited`).
5. **Memory and custom instructions.** Put `Personalization.aboutYou` and `responseStyle` in every system prompt.
   With `useMemory` on (and the conversation's own `useMemory`, and not a temporary chat), extract durable facts
   from conversations into memories and add the relevant ones to the context; `updateMemory`, `deleteMemory` and
   `clearMemories` must really forget (and drop them from any index).
6. **Assistants, spaces, prompts.** A conversation created with `assistantId` answers with the assistant's
   instructions, model, tools and knowledge; with `spaceId`, the space's instructions and files are its context.
   Saved prompts are per user; a shared one gets a `shareUrl` page that lets others copy it.
7. **Usage and cost.** Send `Message.usage` on every finished reply (input and output tokens, cost in micros of the
   conversation's currency, or null when not priced) and `Conversation.usage` on the record: the tokens the next
   request carries (instructions, files, the active path) against the model's `contextWindow`
   (`ModelInfo.contextWindow`), and the totals.
8. **Temporary chats.** A conversation created with `temporary: true` is never listed, never feeds memory, and is
   deleted after a retention period you state in your privacy policy.
9. **Import.** `importConversations` takes batches of parsed conversations (the app parses the export on the
   device); store each as a conversation with its messages, skip a `sourceId` already imported for that user, and
   answer the new ids.
10. **Verify.** Run the app with `API_MODE = 'http'` against staging: `window.__app.requestLog()` (dev and e2e
    builds) lists every request; the Agents tab's views, the composer's tools menu and the Lab's Compare view must
    show your data in all four states.

## Tests to add

<!-- feature: agents -->

- Your server's own tests for the steps above; the client's tests stay as they are (`tests/unit/features/agents`,
  `tests/e2e/shell/agents.spec.ts`).

<!-- /feature -->

- A contract test per endpoint comparing your answers with the mock variants' shapes.

**Done when:** `pnpm verify` is green against the mock, and the views work against your backend.
