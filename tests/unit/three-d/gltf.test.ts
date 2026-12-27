/**
 * Preparing a glTF model for the 3D view (src/lib/gltf): the GLB container, one self-contained GLB out of either
 * container, every refusal with its reason, and the estimate the limits are checked against before parsing.
 */
import { describe, expect, it } from 'vitest';
import { bytesToBase64 } from '../../../src/lib/base64.ts';
import { isGlb, packGlb, unpackGlb, type GltfJson } from '../../../src/lib/gltf/glb.ts';
import { decodeDataUri, estimateModel, MODEL_LIMITS, prepareModel } from '../../../src/lib/gltf/prepare.ts';
import { emptyModelGlb, sampleLampGlb } from '../../../src/mocks/models.ts';

/** A one-triangle glTF: positions (3 × vec3) in buffer 0, indices (3 × u16) in buffer 1. */
function triangle(): { json: GltfJson; positions: Uint8Array; indices: Uint8Array } {
  const positions = new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const indices = new Uint8Array(new Uint16Array([0, 1, 2]).buffer);
  const json: GltfJson = {
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteLength: positions.byteLength },
      { buffer: 1, byteLength: indices.byteLength },
    ],
    buffers: [{ byteLength: positions.byteLength }, { byteLength: indices.byteLength }],
  };
  return { json, positions, indices };
}

const dataUri = (bytes: Uint8Array, type = 'application/octet-stream'): string =>
  `data:${type};base64,${bytesToBase64(bytes)}`;

const text = (json: GltfJson): Uint8Array => new TextEncoder().encode(JSON.stringify(json));

describe('the GLB container', () => {
  it('packs and unpacks JSON and BIN chunks, 4-byte aligned', () => {
    const bin = new Uint8Array([1, 2, 3, 4, 5]);
    const glb = packGlb({ asset: { version: '2.0' } }, bin);
    expect(isGlb(glb)).toBe(true);
    expect(glb.byteLength % 4).toBe(0);
    const parts = unpackGlb(glb);
    expect(parts?.json.asset?.version).toBe('2.0');
    expect([...(parts?.bin ?? [])].slice(0, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it('refuses a truncated file or another container version', () => {
    const glb = sampleLampGlb();
    expect(unpackGlb(glb.slice(0, 40))).toBeNull();
    const v1 = glb.slice();
    new DataView(v1.buffer).setUint32(4, 1, true);
    expect(prepareModel(v1)).toEqual({ ok: false, refusal: 'version' });
  });
});

describe('prepareModel', () => {
  it('passes a self-contained GLB through, with its estimate', () => {
    const result = prepareModel(sampleLampGlb());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.estimate.drawCalls).toBe(4);
    expect(result.estimate.triangles).toBeGreaterThan(500);
    expect(result.glb).toEqual(sampleLampGlb());
  });

  it('makes one GLB of a glTF JSON with data: URI buffers and pictures, nothing left to fetch', () => {
    const { json, positions, indices } = triangle();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const embedded: GltfJson = {
      ...json,
      buffers: [
        { byteLength: positions.byteLength, uri: dataUri(positions) },
        { byteLength: indices.byteLength, uri: dataUri(indices) },
      ],
      images: [{ uri: dataUri(png, 'image/png') }],
    };
    const result = prepareModel(text(embedded));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const parts = unpackGlb(result.glb);
    if (parts === null) throw new Error('not a GLB');
    expect(parts.json.buffers).toEqual([{ byteLength: parts.bin?.byteLength }]);
    expect(parts.json.buffers?.every((buffer) => buffer.uri === undefined)).toBe(true);
    const [image] = parts.json.images ?? [];
    expect(image).toEqual({ bufferView: 2, mimeType: 'image/png' });
    // The views moved with their buffers: each still points at its own bytes.
    const views = parts.json.bufferViews ?? [];
    const bytesOf = (index: number): number[] => {
      const view = views[index];
      if (view === undefined || parts.bin === null) return [];
      const offset = view.byteOffset ?? 0;
      return [...parts.bin.slice(offset, offset + view.byteLength)];
    };
    expect(bytesOf(0)).toEqual([...positions]);
    expect(bytesOf(1)).toEqual([...indices]);
    expect(bytesOf(2)).toEqual([...png]);
    expect(views.every((view) => (view.byteOffset ?? 0) % 4 === 0)).toBe(true);
  });

  it('refuses a model with parts in other files', () => {
    const { json } = triangle();
    expect(prepareModel(text({ ...json, buffers: [{ byteLength: 36, uri: 'lamp.bin' }] }))).toEqual({
      ok: false,
      refusal: 'external',
    });
    const glb = packGlb({ ...json, buffers: [{ byteLength: 36 }], images: [{ uri: 'textures/wood.png' }] }, null);
    expect(prepareModel(glb)).toEqual({ ok: false, refusal: 'external' });
  });

  it('refuses compression it has no decoder for, another glTF version, and what is not glTF', () => {
    const { json } = triangle();
    expect(prepareModel(text({ ...json, extensionsRequired: ['KHR_draco_mesh_compression'] }))).toEqual({
      ok: false,
      refusal: 'compressed',
    });
    expect(prepareModel(text({ ...json, asset: { version: '1.0' } }))).toEqual({ ok: false, refusal: 'version' });
    expect(prepareModel(new TextEncoder().encode('solid cube\nendsolid'))).toEqual({ ok: false, refusal: 'invalid' });
    expect(prepareModel(text({ ...json, asset: {} }))).toEqual({ ok: false, refusal: 'invalid' });
  });

  it('refuses a buffer shorter than it says (a damaged file)', () => {
    const { json, positions } = triangle();
    const broken = {
      ...json,
      buffers: [
        { byteLength: 999, uri: dataUri(positions) },
        { byteLength: 6, uri: 'data:,' },
      ],
    };
    expect(prepareModel(text(broken))).toEqual({ ok: false, refusal: 'invalid' });
  });

  it('refuses over the limits before parsing, and an empty scene', () => {
    const lamp = sampleLampGlb();
    expect(prepareModel(lamp, { ...MODEL_LIMITS, maxBytes: lamp.byteLength - 1 })).toEqual({
      ok: false,
      refusal: 'tooLarge',
    });
    expect(prepareModel(lamp, { ...MODEL_LIMITS, maxTriangles: 100 })).toEqual({ ok: false, refusal: 'tooComplex' });
    expect(prepareModel(lamp, { ...MODEL_LIMITS, maxDrawCalls: 3 })).toEqual({ ok: false, refusal: 'tooComplex' });
    expect(prepareModel(emptyModelGlb())).toEqual({ ok: false, refusal: 'empty' });
  });
});

describe('estimateModel', () => {
  it('counts every instance of a mesh, and strips and fans by their own rule', () => {
    const { json } = triangle();
    expect(estimateModel(json)).toEqual({ triangles: 1, drawCalls: 1 });
    expect(estimateModel({ ...json, nodes: [{ mesh: 0 }, { mesh: 0 }, { children: [0] }] })).toEqual({
      triangles: 2,
      drawCalls: 2,
    });
    const strip: GltfJson = {
      ...json,
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 5 }] }],
      accessors: [{ count: 6 }],
    };
    expect(estimateModel(strip)).toEqual({ triangles: 4, drawCalls: 1 });
    const lines: GltfJson = { ...strip, meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 1 }] }] };
    expect(estimateModel(lines)).toEqual({ triangles: 0, drawCalls: 1 });
  });
});

describe('decodeDataUri', () => {
  it('reads base64 and percent-encoded data, and refuses anything else', () => {
    const png = decodeDataUri('data:image/png;base64,AQID');
    expect([...(png?.bytes ?? [])]).toEqual([1, 2, 3]);
    expect(png?.type).toBe('image/png');
    expect([...(decodeDataUri('data:,a%20b')?.bytes ?? [])]).toEqual([...new TextEncoder().encode('a b')]);
    expect(decodeDataUri('https://example.com/a.bin')).toBeNull();
  });
});
