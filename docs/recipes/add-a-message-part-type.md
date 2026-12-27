# Add a message part type

A chat message carries structured parts besides its text: reasoning, tool calls, citations, attachments, references
to a document, an app, generated pictures or a call. They are the `MessagePart` union in
`src/api/contract/messages.ts`. A new kind is a contract member, a schema, a place in the timeline, a line in the
export and mock data. A coding agent's parts are a separate list with their own registry:
[add an agent part type](add-an-agent-part-type.md).

## Steps

1. **Contract.** Add a member to `MessagePart`: `readonly type: '<type>'` (snake case) and its fields, with a JSDoc
   line saying what it is and which capability shows it. Text is data; a reference to another resource is its id
   (plus the title and version as they were, like the `document` and `app` parts).
2. **Schema.** In `src/api/worker/http/chat.ts`, add the type to the `PART` map (it `satisfies` a record of
   `MessagePartType`) and a `z.object({ type: z.literal(PART.<name>), … }).readonly()` entry to `messagePartSchema`.
   The type test in `tests/unit/api/schemas.test.ts` fails until schema and type match.

<!-- feature: chat -->

3. **Place it** in the reply's flow (`replyFlow()`, `src/app/message-parts/reply-flow.ts`): every chat draws a reply
   as it happened, so the part takes its place among the reasoning, words and tool calls (a `part` item), kept only
   while its capability is on.
4. **Draw it** in `src/app/message-parts/ReplyFlow.tsx` (or through a surface's own drawing, as the Chat tab's canvas
   cards do: `SessionChatHost.canvas`, `src/features/chat/canvas/session-canvas-views.tsx`), built only from library
   components; a heavy one is a module of its own, loaded lazily. A new visual is a library component first
   ([add a component](add-a-component.md)). (The Chat tab's own assistant rows, `MessageRow` and `splitParts`, retired
   with one chat step 17: an assistant chat is the one chat's surface.)

<!-- /feature -->

5. **Export.** `src/app/export/conversation.ts` writes a conversation as Markdown, and `src/app/export/PrintView.tsx`
   prints it (the PDF format):
   - a reference (like `document`, `app`, `image_generation`, `call`): add a case to `referenceLine()`, with its
     words under `exporting.file` in `src/copy/en/exporting.ts`. Both formats list it from there;
   - content the reader may leave out (like `thinking` or `tool_call`): handle it in both files (the Markdown
     writer and the print view's parts), behind a `ConversationOption` in `src/app/export/formats.ts`;
   - the JSON export carries the API's own objects, so the part is in it already.
6. **Mock data.** Put one in a seeded message of `src/mocks/chat.mock.ts`, or stream it in a reply script with
   `partEvent(index, part)`. Replies that depend on another API's state (the canvas, app, image and knowledge
   replies) are planned in `src/api/worker/mock/special-replies.ts`.
7. **The CLI.** `renderPart()` in `packages/cli/src/terminal/parts.ts` answers `''` for kinds the terminal does not
   show. Add a case if it should.
8. **Docs.** Add the member to the `MessagePart` listing under [api-contract › Types](../api-contract.md#types), then
   run `pnpm contract:openapi`.
9. **Look at it:** `pnpm dev`, open a conversation with the part, with its capability on and off, then export it as
   Markdown and PDF.

## Tests to add

- `tests/unit/api/schemas.test.ts` checks the schema infers exactly `MessagePart`.
- `tests/unit/export/conversation.test.ts`: add the part to "writes every part when every option is on", and to the
  options-off test if it follows an option.

<!-- feature: chat -->

- A test like `tests/unit/features/chat/one-chat-images.test.tsx`: `drawsSharedPart()` says the chat draws the part, and
  the reply's row draws it. Its off-state twin, like `tests/unit/features/chat/one-chat-images-off.test.tsx`: with the
  capability off, the part is passed over and the row shows only the text.

<!-- /feature -->

- `packages/cli/test/terminal.test.ts`, if the terminal draws it.

**Done when:** a message with the part shows it in the chat, its export writes it, and `pnpm verify` is green.
