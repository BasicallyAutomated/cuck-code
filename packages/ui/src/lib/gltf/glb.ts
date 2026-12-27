/**
 * The GLB container (glTF 2.0 binary, https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#binary-gltf-layout):
 * a 12-byte header (`glTF`, version 2, total length), then a JSON chunk and an optional BIN chunk, each 4-byte
 * aligned (JSON padded with spaces, BIN with zeros). Pure TypeScript (no DOM): the mock's sample models, the 3D
 * view's preparation step (src/lib/gltf/prepare.ts) and the tests all use it.
 */

export const GLB_MAGIC = 0x46546c67; // 'glTF', little-endian
const CHUNK_JSON = 0x4e4f534a; // 'JSON'
const CHUNK_BIN = 0x004e4942; // 'BIN\0'
const HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const SPACE = 0x20;

/** The glTF JSON, as far as the preparation step reads it (everything else passes through untouched). */
export interface GltfJson {
  readonly asset?: { readonly version?: string; readonly [key: string]: unknown };
  readonly buffers?: readonly { readonly uri?: string; readonly byteLength: number }[];
  readonly bufferViews?: readonly {
    readonly buffer: number;
    readonly byteOffset?: number;
    readonly byteLength: number;
    readonly byteStride?: number;
    readonly target?: number;
  }[];
  readonly images?: readonly { readonly uri?: string; readonly bufferView?: number; readonly mimeType?: string }[];
  readonly accessors?: readonly { readonly count: number; readonly [key: string]: unknown }[];
  readonly meshes?: readonly {
    readonly primitives: readonly {
      readonly attributes: Readonly<Record<string, number>>;
      readonly indices?: number;
      readonly mode?: number;
    }[];
  }[];
  readonly nodes?: readonly { readonly mesh?: number; readonly children?: readonly number[] }[];
  readonly materials?: readonly unknown[];
  readonly textures?: readonly unknown[];
  readonly extensionsRequired?: readonly string[];
  readonly extensionsUsed?: readonly string[];
  readonly [key: string]: unknown;
}

export interface GlbParts {
  readonly json: GltfJson;
  /** The BIN chunk's bytes (the first buffer's), or null when the file has none. */
  readonly bin: Uint8Array<ArrayBuffer> | null;
}

const pad4 = (length: number): number => (length + 3) & ~3;

/** Whether the bytes start with the GLB magic. */
export function isGlb(bytes: Uint8Array): boolean {
  if (bytes.byteLength < HEADER_BYTES) return false;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true) === GLB_MAGIC;
}

/** The container version a GLB header names (2 for glTF 2.0); 0 when the bytes are not a GLB. */
export function glbVersion(bytes: Uint8Array): number {
  if (!isGlb(bytes)) return 0;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true);
}

/** Packs glTF JSON (and the first buffer's bytes) into a GLB. */
export function packGlb(json: GltfJson, bin: Uint8Array | null): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLength = pad4(text.byteLength);
  const binLength = bin === null ? 0 : pad4(bin.byteLength);
  const total = HEADER_BYTES + CHUNK_HEADER_BYTES + jsonLength + (bin === null ? 0 : CHUNK_HEADER_BYTES + binLength);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  let offset = HEADER_BYTES;
  view.setUint32(offset, jsonLength, true);
  view.setUint32(offset + 4, CHUNK_JSON, true);
  offset += CHUNK_HEADER_BYTES;
  out.set(text, offset);
  out.fill(SPACE, offset + text.byteLength, offset + jsonLength);
  offset += jsonLength;
  if (bin !== null) {
    view.setUint32(offset, binLength, true);
    view.setUint32(offset + 4, CHUNK_BIN, true);
    offset += CHUNK_HEADER_BYTES;
    out.set(bin, offset);
  }
  return out;
}

/** The JSON and BIN chunks of a GLB; null when the bytes are not a well-formed version 2 GLB. */
export function unpackGlb(bytes: Uint8Array): GlbParts | null {
  if (!isGlb(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(4, true);
  const length = view.getUint32(8, true);
  if (version !== 2 || length > bytes.byteLength) return null;
  let offset = HEADER_BYTES;
  let json: GltfJson | null = null;
  let bin: Uint8Array<ArrayBuffer> | null = null;
  while (offset + CHUNK_HEADER_BYTES <= length) {
    const chunkLength = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    const start = offset + CHUNK_HEADER_BYTES;
    if (start + chunkLength > length) return null;
    const data = bytes.slice(start, start + chunkLength);
    if (type === CHUNK_JSON && json === null) {
      json = parseJson(new TextDecoder().decode(data));
      if (json === null) return null;
    } else if (type === CHUNK_BIN && bin === null) {
      bin = data;
    }
    offset = start + chunkLength;
  }
  return json === null ? null : { json, bin };
}

/** glTF JSON text as an object; null when it is not a JSON object. */
export function parseJson(text: string): GltfJson | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as GltfJson) : null;
  } catch {
    return null;
  }
}
