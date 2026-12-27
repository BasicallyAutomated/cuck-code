/**
 * A .gltf that keeps its buffers and pictures in other files (`scene.bin`, `textures/wood.png`) becomes one that
 * carries them as data: URIs, which src/lib/gltf/prepare.ts then packs into a single self-contained GLB. The Code tab
 * fetches each part through the project's own file API (`load`, relative to the .gltf), so nothing is fetched by URL.
 *
 * Only RELATIVE references are followed: an absolute path, a scheme (`https:`, `file:`) or a protocol-relative URL is
 * left as it is, and prepare.ts then refuses the model as needing other files. A part `load` cannot find (it answers
 * null) is left too. A GLB, or bytes that are not glTF JSON, come back untouched.
 */
import { bytesToBase64 } from '../base64.ts';
import { isGlb, type GltfJson } from './glb.ts';

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

/** A reference to a sibling file: no scheme, not rooted. */
export function isRelativeUri(uri: string): boolean {
  return !/^[a-z][a-z0-9+.-]*:/i.test(uri) && !uri.startsWith('/') && !uri.startsWith('\\');
}

function typeOfUri(uri: string): string {
  const dot = uri.lastIndexOf('.');
  return (dot < 0 ? undefined : IMAGE_TYPES[uri.slice(dot + 1).toLowerCase()]) ?? 'application/octet-stream';
}

interface Part {
  uri?: string;
}

export async function inlineGltfResources(
  bytes: Uint8Array<ArrayBuffer>,
  load: (uri: string) => Promise<Blob | null>,
): Promise<Uint8Array<ArrayBuffer>> {
  if (isGlb(bytes)) return bytes;
  let json: GltfJson;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return bytes;
    json = parsed as GltfJson;
  } catch {
    return bytes;
  }
  const parts = [...((json.buffers ?? []) as unknown as Part[]), ...((json.images ?? []) as unknown as Part[])];
  const wanted = [
    ...new Set(parts.flatMap((part) => (part.uri !== undefined && isRelativeUri(part.uri) ? [part.uri] : []))),
  ];
  if (wanted.length === 0) return bytes;
  const loaded = new Map<string, string>();
  await Promise.all(
    wanted.map(async (uri) => {
      const blob = await load(uri);
      if (blob === null) return;
      loaded.set(uri, `data:${typeOfUri(uri)};base64,${bytesToBase64(new Uint8Array(await blob.arrayBuffer()))}`);
    }),
  );
  for (const part of parts) {
    const replacement = part.uri === undefined ? undefined : loaded.get(part.uri);
    if (replacement !== undefined) part.uri = replacement;
  }
  return new TextEncoder().encode(JSON.stringify(json));
}
