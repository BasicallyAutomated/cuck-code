/**
 * The image replies in the mock (src/mocks/images.mock.ts › IMAGE_REPLY): a send asking to draw, paint or picture
 * something gets a reply that generates pictures from the message. The generation is made when the reply's
 * `image_generation` part plays (so a reply that fails before it makes none), in the image store the images
 * endpoints serve, and the script's template part is bound to it there and in the terminal message.
 */
import type { MessagePart, SendMessageRequest } from '../../contract/index.ts';
import { IMAGE_REPLY, imageReplyStream } from '../../../mocks/images.mock.ts';
import type { MockStreamVariants } from '../../../mocks/types.ts';
import type { MockContext } from './context.ts';

export interface ImageReply {
  readonly script: MockStreamVariants;
  bind(part: MessagePart): MessagePart;
}

/** The image reply a send gets, or null for an ordinary one. */
export function planImageReply(
  mock: MockContext,
  conversationId: string,
  request: SendMessageRequest,
): ImageReply | null {
  if (!IMAGE_REPLY.ask.test(request.content)) return null;
  let made: MessagePart | null = null;
  return {
    script: imageReplyStream,
    bind(part) {
      if (part.type !== 'image_generation' || part.generationId !== IMAGE_REPLY.templateGenerationId) return part;
      if (made === null) {
        const generation = mock.images.generate(
          { prompt: request.content, count: IMAGE_REPLY.count, aspect: IMAGE_REPLY.aspect },
          conversationId,
        );
        made = { type: 'image_generation', generationId: generation.id, prompt: generation.prompt };
      }
      return made;
    },
  };
}

/**
 * The `image_generation` part a projectless chat's reply writes for these words (the Chat tab on sessions, "draw a
 * lighthouse"): the pictures are made as the part plays. Null: no picture was asked for.
 */
export function planImagePart(mock: MockContext, conversationId: string, content: string): MessagePart | null {
  const reply = planImageReply(mock, conversationId, { content } as SendMessageRequest);
  return reply?.bind({ type: 'image_generation', generationId: IMAGE_REPLY.templateGenerationId, prompt: '' }) ?? null;
}
