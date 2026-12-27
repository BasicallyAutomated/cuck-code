/**
 * Copy owned by the shared media behaviour (src/app/images: the generation card and the image editor; src/app/media:
 * players for files in messages). Every user-visible string comes from the catalog.
 */
export const media = {
  generation: {
    /** The ImageVariations group of one generation. */
    variations: 'Pictures for “{prompt}”',
    count: { one: '{count} picture', other: '{count} pictures' },
    meta: '{count} · {aspect}',
    kind: {
      generate: 'Generated',
      regenerate: 'Regenerated',
      upscale: 'Upscaled',
      inpaint: 'Edited',
      outpaint: 'Extended',
      crop: 'Cropped',
    },
    aspect: {
      square: 'Square',
      landscape: 'Landscape',
      portrait: 'Portrait',
      wide: 'Wide',
    },
    actions: 'Picture actions',
    upscale: 'Upscale',
    edit: 'Edit',
    regenerate: 'Regenerate',
    download: 'Download',
    /** The chosen picture's file name when it is saved. */
    fileName: 'picture-{id}.png',
    chooseFirst: 'Choose a picture first',
    loading: 'Loading the pictures',
    failed: 'Couldn’t load these pictures.',
    retry: 'Try again',
    working: {
      upscale: 'Upscaling…',
      regenerate: 'Making new pictures…',
      edit: 'Editing…',
    },
    done: {
      upscale: 'Upscaled picture ready',
      regenerate: 'New pictures ready',
      edit: 'Edited picture ready',
    },
    actionFailed: 'That didn’t work',
    empty: {
      title: 'No pictures left',
      description: 'Every picture of this generation was deleted.',
    },
    derived: 'Made from it',
  },
  editor: {
    title: 'Edit the picture',
    mode: 'What to do',
    inpaint: 'Repaint',
    outpaint: 'Extend',
    crop: 'Crop',
    mask: 'Mask: paint what to change',
    prompt: 'What to paint',
    promptHint: 'Leave it empty to keep the original prompt.',
    direction: 'Which way',
    directions: {
      all: 'Every side',
      left: 'Left',
      right: 'Right',
      up: 'Up',
      down: 'Down',
    },
    shape: 'Shape',
    preview: 'The picture, with the crop frame',
    apply: 'Apply',
    cancel: 'Cancel',
    paintFirst: 'Paint over the part to change first',
  },
  player: {
    /** A video or audio file in a message, named by its file name. */
    video: 'Video: {name}',
    audio: 'Audio: {name}',
    loading: 'Loading {name}',
    failed: 'Couldn’t play {name}.',
    captions: 'Captions',
  },
} as const;
