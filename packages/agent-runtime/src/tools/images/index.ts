/**
 * The `images` folder (A2.15, first half): `read_image` hands a picture from the project to the model as an image part
 * (the host's `fs.readImage`: PNG, JPEG, GIF or WebP, with its type and size). The picture reaches the model through
 * the tool result's `image` field, which the runtime's model port turns into an image content block.
 */
import { defineTool, defineToolSet } from '../types.ts';
import { hostCall } from '../shared/host-call.ts';
import { f, object } from '../shared/schema.ts';

const input = object({
  path: f.string('The picture, relative to the project root (PNG, JPEG, GIF or WebP).', { min: 1, max: 4096 }),
  max_edge: f
    .integer('Ask the host to scale the longest edge down to this many pixels, when it can.', { min: 16, max: 8192 })
    .optional(),
});

export const toolset = defineToolSet('images', () => [
  defineTool({
    name: 'read_image',
    description:
      'Looks at a picture file in the project (screenshot, diagram, mockup) and returns its type, pixel size and the ' +
      'image itself for you to see. Only PNG, JPEG, GIF and WebP; a bigger picture than the read limit is refused with ' +
      'the limit (the host may scale it when it can: `scaled` says so). Text files are refused: use read_file.',
    input: input.schema,
    inputJsonSchema: input.json,
    readOnly: true,
    effect: 'edit',
    tier: 1,
    gatedBy: 'host',
    target: (args) => args.path,
    async execute(context, args) {
      const read = await hostCall(context, 'fs.readImage', {
        path: args.path,
        ...(args.max_edge === undefined ? {} : { maxEdge: args.max_edge }),
      });
      if (!read.ok) return read;
      const { path, mediaType, data, width, height, size, scaled } = read.value;
      return { ok: true, value: { path, mediaType, width, height, size, scaled, image: { mediaType, data } } };
    },
  }),
]);
