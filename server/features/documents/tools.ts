/**
 * The `canvas` tool folder (issue engine-documents-assistants): a chat's reply writes the document beside the chat, as
 * the mock's canvas replies do (src/api/worker/mock/canvas.ts), on the engine:
 *
 *   write_document   a new document, or a new version of one (the open one: the turn read its id and text,
 *                    ./agent.ts › openDocumentText); the reply carries its `document` part, the canvas's card
 *
 * The write is the reply's own output inside the app and every version is kept (the canvas steps back to any), so,
 * like `set_timer`, it runs in every mode without asking (`readOnly`, effect `memory`). Only the person's own
 * documents: anyone else's answers as not found.
 */
import * as z from 'zod';
import type { Part } from '@cuckcode/agent-runtime';
import { defineTool, defineToolSet, type ToolSet } from '../../../packages/agent-runtime/src/tools/types.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { HttpError } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { WRITE_DOCUMENT, writeAsAssistant } from './agent.ts';

export const CANVAS_FOLDER = 'canvas';

const writeInput = z.object({
  documentId: z
    .uuid()
    .optional()
    .describe('The document to change (the open one’s id, as the message gave it). Leave out to write a new one.'),
  title: z.string().max(500).optional().describe('A new document’s title; for a change, only to rename it.'),
  body: z.string().max(1_000_000).describe('The WHOLE document as markdown (not a diff): it replaces the text.'),
  summary: z.string().min(1).max(200).describe('What you did, one short line ("Shortened to the three decisions").'),
});

/** The canvas tools for `principal`'s sessions. */
export function createCanvasToolSet(services: AppServices, principal: Principal): ToolSet {
  return defineToolSet(CANVAS_FOLDER, () => [
    defineTool<typeof writeInput, unknown>({
      name: WRITE_DOCUMENT,
      description:
        'Writes a document the person sees beside the chat (the canvas): a draft, a plan, a letter, notes. Without ' +
        'documentId it writes a new document; with one (the document open beside the chat, named in the message) it ' +
        'saves a new version of it ("make it shorter", "add a section"). Send the whole text as markdown. Every ' +
        'version is kept, so the person can step back. Use it when they ask for a document or to change the open one, ' +
        'not for ordinary answers.',
      input: writeInput,
      inputJsonSchema: z.toJSONSchema(writeInput),
      readOnly: true,
      effect: 'memory',
      tier: 1,
      target: (input) => `${input.documentId === undefined ? 'new document' : 'document'}: ${input.summary}`,
      async execute(context, input) {
        const orgId = principal.org?.id;
        if (orgId === undefined) return { ok: false, reason: 'refused', message: 'No organisation to keep it in.' };
        try {
          const written = await writeAsAssistant(services, { userId: principal.userId, orgId }, input);
          // The canvas's card, in the reply where it was written (kept with the turn's cards, ../sessions/cards.ts).
          context.emitPart({
            ...written,
            id: `document:${written.documentId}:${String(written.version)}`,
          } as unknown as Part);
          return {
            ok: true,
            value: { documentId: written.documentId, version: written.version, title: written.title },
          };
        } catch (error) {
          const missing = error instanceof HttpError && error.code === 'not_found';
          return {
            ok: false,
            reason: missing ? 'gap' : 'failed',
            message: missing
              ? 'No such document of the person’s: leave documentId out to write a new one.'
              : error instanceof Error
                ? error.message
                : String(error),
          };
        }
      },
    }),
  ]);
}
