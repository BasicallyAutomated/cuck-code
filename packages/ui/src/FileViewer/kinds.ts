/**
 * Which viewer a file name gets (FileViewer): by its extension, from one table. A pure function, so the choice is
 * tested without a browser and the Code tab can ask the same question (does this file have a viewer?).
 *
 * `type` is the media type a blob: URL of the file is made with (the bytes' own type is not trusted: a local file
 * comes with none). SVG is a picture here and is only ever drawn by an `<img>`, which never runs it.
 */
import type { ModelFormat, TextureFormat } from '../types.ts';

export type FileViewerChoice =
  | { readonly kind: 'image'; readonly type: string }
  | { readonly kind: 'video'; readonly type: string }
  | { readonly kind: 'audio'; readonly type: string }
  | { readonly kind: 'model'; readonly format: ModelFormat }
  | { readonly kind: 'texture'; readonly format: TextureFormat }
  | { readonly kind: 'pdf' }
  | { readonly kind: 'other' };

const IMAGES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
};
const VIDEOS: Readonly<Record<string, string>> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
};
const AUDIO: Readonly<Record<string, string>> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
};
const MODELS: ReadonlySet<string> = new Set<ModelFormat>(['glb', 'gltf', 'obj', 'stl', 'ply']);
const TEXTURES: ReadonlySet<string> = new Set<TextureFormat>(['dds', 'tga', 'hdr', 'exr']);

/** The extension of a file name, lower case, without the dot ('' for none; `.gitignore` has none). */
export function extensionOf(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot + 1).toLowerCase();
}

export function viewerFor(name: string): FileViewerChoice {
  const extension = extensionOf(name);
  const image = IMAGES[extension];
  if (image !== undefined) return { kind: 'image', type: image };
  const video = VIDEOS[extension];
  if (video !== undefined) return { kind: 'video', type: video };
  const audio = AUDIO[extension];
  if (audio !== undefined) return { kind: 'audio', type: audio };
  if (MODELS.has(extension)) return { kind: 'model', format: extension as ModelFormat };
  if (TEXTURES.has(extension)) return { kind: 'texture', format: extension as TextureFormat };
  if (extension === 'pdf') return { kind: 'pdf' };
  return { kind: 'other' };
}

/** The directory part of a path ('' for none): where a .gltf's own files are looked for. */
export function directoryOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

/**
 * A path a file names, resolved against the folder of the file that names it: `..` and `.` collapse. null when it
 * would leave the project (the server refuses that too).
 */
export function resolveBeside(folder: string, reference: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(reference);
  } catch {
    return null;
  }
  // A reference must end in a file name: `.`, `..` and a trailing slash name a folder.
  if (['', '.', '..'].includes(decoded.split('/').pop() ?? '')) return null;
  const parts = folder === '' ? [] : folder.split('/');
  for (const part of decoded.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (parts.pop() === undefined) return null;
    } else parts.push(part);
  }
  return parts.length === 0 ? null : parts.join('/');
}
