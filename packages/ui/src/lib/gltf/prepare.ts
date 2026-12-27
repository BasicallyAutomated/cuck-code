/**
 * Getting a glTF model ready for the 3D view (packages/ui/src/ThreeD), before any 3D code loads: pure TypeScript, so a model
 * the view would refuse is refused without downloading the 3D engine.
 *
 *  - The container: a GLB, or a glTF JSON file. Either comes out as ONE self-contained GLB: every buffer and every
 *    picture moves into the binary chunk. The engine then reads nothing over the network: data: URIs would be
 *    `fetch`ed, which the CSP's `connect-src` forbids, and pictures load from blob: URLs, which `img-src` allows.
 *  - Refusals, each with its reason (the view says it in words): not a glTF 2.0 file (`invalid`, `version`), parts
 *    in other files (`external`: a blob has no folder to resolve them against), compression that needs a decoder
 *    the view does not ship (`compressed`: Draco, meshopt, KTX2/Basis; each is a WebAssembly or worker module of its
 *    own), too many bytes, triangles or draw calls (`tooLarge`, `tooComplex`), nothing to draw (`empty`).
 *  - The estimate counts triangles and draw calls from the accessors, so a model far over the limits is refused
 *    before its geometry reaches the GPU; the view measures the real figures once it is parsed.
 */
import { base64ToBytes } from '../base64.ts';
import { glbVersion, isGlb, packGlb, parseJson, unpackGlb, type GltfJson } from './glb.ts';

/** Why a model is not shown. */
export type ModelRefusal =
  'invalid' | 'version' | 'external' | 'compressed' | 'tooLarge' | 'tooComplex' | 'textures' | 'empty';

/** What a preview accepts. A model over one of them is refused with a message, never half-drawn. */
export interface ModelLimits {
  /** The file's size in bytes. */
  readonly maxBytes: number;
  /** Triangles drawn (each instance of a mesh counts). */
  readonly maxTriangles: number;
  /** Draw calls: mesh primitives drawn (each instance counts). */
  readonly maxDrawCalls: number;
  /** The largest texture side, in pixels (checked once the pictures are decoded). */
  readonly maxTextureSize: number;
}

/**
 * The defaults: comfortable on a mid-range phone. 25 MB is a detailed product model with textures; a million
 * triangles and 512 draw calls keep orbiting smooth; 4096 px is the texture size every WebGL 2 GPU supports.
 */
export const MODEL_LIMITS: ModelLimits = {
  maxBytes: 25_000_000,
  maxTriangles: 1_000_000,
  maxDrawCalls: 512,
  maxTextureSize: 4096,
};

/** Extensions that need a decoder the view does not ship (a model that requires one is refused). */
export const UNSUPPORTED_EXTENSIONS: readonly string[] = [
  'KHR_draco_mesh_compression',
  'EXT_meshopt_compression',
  'KHR_meshopt_compression',
  'KHR_texture_basisu',
];

/** The model's size, read from its accessors (before parsing). */
export interface ModelEstimate {
  readonly triangles: number;
  readonly drawCalls: number;
}

export type PreparedModel =
  | { readonly ok: true; readonly glb: Uint8Array<ArrayBuffer>; readonly estimate: ModelEstimate }
  | { readonly ok: false; readonly refusal: ModelRefusal };

const refuse = (refusal: ModelRefusal): PreparedModel => ({ ok: false, refusal });

const DATA_URI = /^data:([^,;]*)((?:;[^,;]*)*?)(;base64)?,(.*)$/s;

/** A data: URI's bytes and media type; null when it is not one. */
export function decodeDataUri(uri: string): { readonly bytes: Uint8Array<ArrayBuffer>; readonly type: string } | null {
  const match = DATA_URI.exec(uri);
  if (match === null) return null;
  const [, type = '', , base64, payload = ''] = match;
  try {
    const bytes = base64 === undefined ? new TextEncoder().encode(decodeURIComponent(payload)) : base64ToBytes(payload);
    return { bytes: new Uint8Array(bytes), type };
  } catch {
    return null;
  }
}

// glTF primitive modes: 4 triangles (the default), 5 a strip, 6 a fan; points and lines draw no triangles.
const TRIANGLES = 4;
const TRIANGLE_STRIP = 5;
const TRIANGLE_FAN = 6;

/** Triangles and draw calls, from the accessor counts: every node that shows a mesh draws its primitives. */
export function estimateModel(json: GltfJson): ModelEstimate {
  const accessors = json.accessors ?? [];
  const meshes = json.meshes ?? [];
  const perMesh = meshes.map((mesh) =>
    mesh.primitives.reduce(
      (sum, primitive) => {
        const accessor = primitive.indices ?? primitive.attributes['POSITION'];
        const count = accessor === undefined ? 0 : (accessors[accessor]?.count ?? 0);
        const mode = primitive.mode ?? TRIANGLES;
        const triangles =
          mode === TRIANGLES
            ? Math.floor(count / 3)
            : mode === TRIANGLE_STRIP || mode === TRIANGLE_FAN
              ? Math.max(0, count - 2)
              : 0;
        return { triangles: sum.triangles + triangles, drawCalls: sum.drawCalls + 1 };
      },
      { triangles: 0, drawCalls: 0 },
    ),
  );
  const shown = (json.nodes ?? []).flatMap((node) => (node.mesh === undefined ? [] : [node.mesh]));
  // A file without nodes (unusual, but valid for a mesh library) is counted once per mesh.
  const instances = shown.length > 0 ? shown : meshes.map((_mesh, index) => index);
  return instances.reduce<ModelEstimate>(
    (sum, index) => ({
      triangles: sum.triangles + (perMesh[index]?.triangles ?? 0),
      drawCalls: sum.drawCalls + (perMesh[index]?.drawCalls ?? 0),
    }),
    { triangles: 0, drawCalls: 0 },
  );
}

const align4 = (value: number): number => (value + 3) & ~3;

/**
 * One self-contained GLB from the file's JSON and BIN chunk: data: URI buffers are decoded and every buffer is laid
 * end to end in one binary chunk (4-byte aligned, the bufferViews' offsets moved with them); data: URI pictures
 * move in as bufferViews. A part in another file refuses the model.
 */
function selfContained(json: GltfJson, bin: Uint8Array | null): { json: GltfJson; bin: Uint8Array } | ModelRefusal {
  const buffers = json.buffers ?? [];
  const images = json.images ?? [];
  const external = (uri: string | undefined): boolean => uri !== undefined && !uri.startsWith('data:');
  if (buffers.some((buffer) => external(buffer.uri)) || images.some((image) => external(image.uri))) {
    return 'external';
  }
  const chunks: Uint8Array[] = [];
  const starts: number[] = [];
  let length = 0;
  const append = (bytes: Uint8Array): number => {
    const start = align4(length);
    if (start > length) chunks.push(new Uint8Array(start - length));
    chunks.push(bytes);
    length = start + bytes.byteLength;
    return start;
  };
  for (const [index, buffer] of buffers.entries()) {
    let bytes: Uint8Array | null;
    if (buffer.uri === undefined) bytes = index === 0 ? bin : null;
    else bytes = decodeDataUri(buffer.uri)?.bytes ?? null;
    if (bytes === null || bytes.byteLength < buffer.byteLength) return 'invalid';
    starts.push(append(bytes.subarray(0, buffer.byteLength)));
  }
  const bufferViews = (json.bufferViews ?? []).map((view) => {
    const start = starts[view.buffer];
    return start === undefined ? null : { ...view, buffer: 0, byteOffset: (view.byteOffset ?? 0) + start };
  });
  if (bufferViews.some((view) => view === null)) return 'invalid';
  const views = bufferViews.filter((view) => view !== null);
  const movedImages = images.map((image) => {
    if (image.uri === undefined) return image;
    const decoded = decodeDataUri(image.uri);
    if (decoded === null) return null;
    const byteOffset = append(decoded.bytes);
    views.push({ buffer: 0, byteOffset, byteLength: decoded.bytes.byteLength });
    const { uri: _uri, ...rest } = image;
    return { ...rest, bufferView: views.length - 1, mimeType: image.mimeType ?? decoded.type };
  });
  const kept = movedImages.filter((image) => image !== null);
  if (kept.length < movedImages.length) return 'invalid';
  const merged = new Uint8Array(align4(length));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    json: {
      ...json,
      buffers: merged.byteLength === 0 ? [] : [{ byteLength: merged.byteLength }],
      ...(json.bufferViews === undefined && views.length === 0 ? {} : { bufferViews: views }),
      ...(json.images === undefined ? {} : { images: kept }),
    },
    bin: merged,
  };
}

/** Whether a GLB's parts are already all in its binary chunk (nothing to move). */
function alreadySelfContained(json: GltfJson): boolean {
  const buffers = json.buffers ?? [];
  return (
    buffers.length <= 1 &&
    buffers.every((buffer) => buffer.uri === undefined) &&
    (json.images ?? []).every((image) => image.uri === undefined)
  );
}

/** The file's bytes, checked against `limits` and made one self-contained GLB (see the header). */
export function prepareModel(bytes: Uint8Array, limits: ModelLimits = MODEL_LIMITS): PreparedModel {
  if (bytes.byteLength > limits.maxBytes) return refuse('tooLarge');
  let json: GltfJson | null;
  let bin: Uint8Array | null = null;
  const glb = isGlb(bytes);
  if (glb) {
    const parts = unpackGlb(bytes);
    if (parts === null) return refuse(glbVersion(bytes) === 2 ? 'invalid' : 'version');
    json = parts.json;
    bin = parts.bin;
  } else {
    json = parseJson(new TextDecoder().decode(bytes));
  }
  if (json === null) return refuse('invalid');
  const version = json.asset?.version;
  if (typeof version !== 'string') return refuse('invalid');
  if (!version.startsWith('2.')) return refuse('version');
  if ((json.extensionsRequired ?? []).some((name) => UNSUPPORTED_EXTENSIONS.includes(name))) {
    return refuse('compressed');
  }
  const estimate = estimateModel(json);
  if (estimate.drawCalls === 0) return refuse('empty');
  if (estimate.triangles > limits.maxTriangles || estimate.drawCalls > limits.maxDrawCalls) return refuse('tooComplex');
  if (glb && alreadySelfContained(json)) return { ok: true, glb: new Uint8Array(bytes), estimate };
  const packed = selfContained(json, bin);
  if (typeof packed === 'string') return refuse(packed);
  return { ok: true, glb: packGlb(packed.json, packed.bin.byteLength === 0 ? null : packed.bin), estimate };
}
