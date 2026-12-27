/**
 * How the project index stores a vector (`knowledge_embeddings`): Float32 little-endian, L2-normalized (so a dot
 * product is the cosine), plus its sign bits (one bit per dimension, set when the value is positive) for the resident
 * coarse index (./resident.ts). Both are BLOBs; no native extension is needed.
 */

/** The normalized Float32 vector of `values` (a zero vector stays zero). */
export function normalized(values: readonly number[] | Float32Array): Float32Array {
  const out = Float32Array.from(values);
  let norm = 0;
  for (const value of out) norm += value * value;
  norm = Math.sqrt(norm);
  if (norm > 0) for (let i = 0; i < out.length; i += 1) out[i] = (out[i] ?? 0) / norm;
  return out;
}

/** The little-endian bytes of a Float32 vector. */
export function vecBlob(vector: Float32Array): Uint8Array {
  const view = new DataView(new ArrayBuffer(vector.length * 4));
  vector.forEach((value, i) => {
    view.setFloat32(i * 4, value, true);
  });
  return new Uint8Array(view.buffer);
}

const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** A stored vector back as Float32 (copied, so the result is aligned whatever the driver handed over). */
export function vecOf(blob: Uint8Array): Float32Array {
  const length = Math.floor(blob.byteLength / 4);
  if (LITTLE_ENDIAN) return new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + length * 4));
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) out[i] = view.getFloat32(i * 4, true);
  return out;
}

/** Sign bits: bit i of byte i>>3 is set when vector[i] > 0. */
export function signBits(vector: Float32Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(vector.length / 8));
  for (let i = 0; i < vector.length; i += 1)
    if ((vector[i] ?? 0) > 0) out[i >> 3] = (out[i >> 3] ?? 0) | (1 << (i & 7));
  return out;
}

export function dot(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

/** A vector as both stored blobs. */
export function encodeVector(values: readonly number[]): { readonly vec: Uint8Array; readonly bits: Uint8Array } {
  const vector = normalized(values);
  return { vec: vecBlob(vector), bits: signBits(vector) };
}
