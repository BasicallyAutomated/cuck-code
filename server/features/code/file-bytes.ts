/**
 * `GET …/file-bytes`: one project file's raw bytes for the Code tab's viewers (images, video, audio, 3D, textures).
 *
 * The same door as the text read: `fs.stat` through the project's tool host first (the path is confined to the
 * project, protected paths and symlinks out of the tree are refused, a folder is refused), then the bytes through the
 * confined `NodeFs`. The route cuts HTTP `Range` from the whole content (../../core/http/routes.ts › `bytes`), so a
 * video or audio element can seek; a file over `CODE_FILE_BYTES_MAX` is `validation` (the viewers offer Download).
 *
 * The type comes from the NAME, from a short table of what the viewers draw; anything else, and anything a browser
 * could run as a page or a script (HTML, SVG as a document, JS), is `application/octet-stream` — the viewers read
 * SVG as a picture through an `<img>`, which does not run it, whatever the type says.
 */
import { createHash } from 'node:crypto';
import { NodeFs } from '../../../packages/tool-host/src/node/index.ts';
import { ToolFailure } from '../../../packages/tool-host/src/protocol/errors.ts';
import { CODE_FILE_BYTES_MAX } from '../../../src/api/contract/code.ts';
import { HttpError } from '../../core/errors.ts';
import type { BytesAnswer } from '../../core/http/routes.ts';
import type { ToolHost } from '../../../packages/tool-host/src/host/types.ts';
import { runTool, TOOL_ERROR_TO_API } from './tools.ts';
import type { OpenProject } from './workspace.ts';

const TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  pdf: 'application/pdf',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
};

export function contentTypeOf(path: string): string {
  const dot = path.lastIndexOf('.');
  const extension = dot < 0 ? '' : path.slice(dot + 1).toLowerCase();
  return TYPES[extension] ?? 'application/octet-stream';
}

export async function readFileBytes(host: ToolHost, project: OpenProject, path: string): Promise<BytesAnswer> {
  const stat = await runTool(host, 'fs.stat', { path });
  if (stat.size > CODE_FILE_BYTES_MAX) throw new HttpError('validation', 'The file is too large to show.');
  let bytes: Uint8Array;
  try {
    bytes = await (await NodeFs.create(project.dir)).readFile(stat.path);
  } catch (error) {
    if (error instanceof ToolFailure) throw new HttpError(TOOL_ERROR_TO_API[error.error.code], error.error.message);
    throw error;
  }
  if (bytes.length > CODE_FILE_BYTES_MAX) throw new HttpError('validation', 'The file is too large to show.');
  return {
    bytes,
    type: contentTypeOf(stat.path),
    etag: createHash('sha256').update(bytes).digest('hex').slice(0, 32),
  };
}
