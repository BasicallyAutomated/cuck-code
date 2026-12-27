/**
 * Pictures in a projectless chat (2026-11-24). The chat has no folder
 * for `read_image` to open a file from, so a picture goes to the model as an image block of the message it was attached
 * to. The turn's input text names each acceptable picture with a marker (`PICTURE_MARKER`), and the chat's model port
 * (`withPictures`) adds the block to every request whose user message carries a marker: the same message on every
 * later turn too, since the history is re-sent as text. Which pictures are acceptable is the Claude Code lane's rule
 * (../sessions/engine-images.ts). The model chain is walked for a model with images; a request that fails before it
 * answers because of them is sent once more without them, the pictures named only.
 */
import type { ModelEvent, ModelMessage, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import type { AppServices } from '../../core/module.ts';
import { engineImageOf, MAX_IMAGE_BASE64_CHARS } from '../sessions/engine-images.ts';

const IMAGE_TYPES: ReadonlySet<string> = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const MAX_PICTURE_BYTES = Math.floor((MAX_IMAGE_BASE64_CHARS / 4) * 3);

/** The marker line for a picture the model is shown (its attachment id). */
export const pictureMarker = (attachmentId: string): string => `[picture attached: ${attachmentId}]`;
const MARKER = /\[picture attached: ([0-9a-f-]{36})\]/g;

/** Whether an attachment can be shown to the model as a picture. */
export const isShowablePicture = (file: { readonly mimeType: string; readonly sizeBytes: number }): boolean =>
  IMAGE_TYPES.has(file.mimeType) && file.sizeBytes <= MAX_PICTURE_BYTES;

async function readAll(stream: AsyncIterable<unknown>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

/** `port` with the pictures its requests' messages name added as image blocks. */
export function withPictures(services: AppServices, orgId: string, port: ModelPort): ModelPort {
  const cache = new Map<string, { readonly mediaType: string; readonly data: string } | null>();
  const pictureOf = async (id: string) => {
    if (cache.has(id)) return cache.get(id) ?? null;
    let found: { readonly mediaType: string; readonly data: string } | null = null;
    try {
      const bytes = await readAll(await services.storage.get(`${orgId}/${id}`));
      // The declared type is the one the bytes are (the picture's own signature decides).
      for (const type of IMAGE_TYPES) {
        found = engineImageOf(bytes, type);
        if (found !== null) break;
      }
    } catch (error) {
      services.log.warn({ err: error, attachmentId: id }, 'chat: a picture could not be read for the model');
    }
    cache.set(id, found);
    return found;
  };
  const shown = async (messages: readonly ModelMessage[]): Promise<readonly ModelMessage[] | null> => {
    let any = false;
    const out: ModelMessage[] = [];
    for (const message of messages) {
      const ids =
        message.role === 'user'
          ? message.content.flatMap((part) =>
              part.type === 'text' ? [...part.text.matchAll(MARKER)].map((found) => found[1] ?? '') : [],
            )
          : [];
      const blocks = [];
      for (const id of new Set(ids)) {
        const picture = await pictureOf(id);
        if (picture !== null) blocks.push({ type: 'image' as const, ...picture });
      }
      if (blocks.length === 0) out.push(message);
      else {
        any = true;
        out.push({ ...message, content: [...message.content, ...blocks] });
      }
    }
    return any ? out : null;
  };
  return {
    async *stream(request: ModelRequest): AsyncGenerator<ModelEvent> {
      const withBlocks = await shown(request.messages);
      if (withBlocks === null) {
        yield* port.stream(request);
        return;
      }
      let began = false;
      try {
        for await (const event of port.stream({ ...request, messages: withBlocks })) {
          began = true;
          yield event;
        }
      } catch (error) {
        if (began || request.signal.aborted) throw error;
        services.log.warn({ err: error }, 'chat: the model refused the pictures; sent again without them');
        yield* port.stream(request);
      }
    },
  };
}
