import { describe, expect, it } from 'vitest';
import { inlineGltfResources, isRelativeUri } from './inline.ts';
import { prepareModel } from './prepare.ts';

const text = (value: unknown): Uint8Array<ArrayBuffer> => new TextEncoder().encode(JSON.stringify(value));

/** A one-triangle glTF whose positions live in `tri.bin` (36 bytes: three float32 vertices). */
const GLTF = {
  asset: { version: '2.0' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
  bufferViews: [{ buffer: 0, byteLength: 36 }],
  buffers: [{ uri: 'tri.bin', byteLength: 36 }],
};
const BIN = new Uint8Array(36);

describe('inlineGltfResources', () => {
  it('moves a .gltf’s sibling files in, so the model prepares as one GLB', async () => {
    expect(prepareModel(text(GLTF)).ok).toBe(false);
    const asked: string[] = [];
    const inlined = await inlineGltfResources(text(GLTF), (uri) => {
      asked.push(uri);
      return Promise.resolve(new Blob([BIN]));
    });
    expect(asked).toEqual(['tri.bin']);
    const prepared = prepareModel(inlined);
    expect(prepared.ok && prepared.estimate.triangles).toBe(1);
  });

  it('leaves a part it cannot find, an absolute reference and a GLB as they are', async () => {
    const missing = await inlineGltfResources(text(GLTF), () => Promise.resolve(null));
    expect(prepareModel(missing)).toMatchObject({ ok: false, refusal: 'external' });
    const remote = text({ ...GLTF, buffers: [{ uri: 'https://example.com/tri.bin', byteLength: 36 }] });
    let called = false;
    const same = await inlineGltfResources(remote, () => {
      called = true;
      return Promise.resolve(new Blob([BIN]));
    });
    expect(called).toBe(false);
    expect(same).toBe(remote);
    const glb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 12, 0, 0, 0]);
    expect(await inlineGltfResources(glb, () => Promise.resolve(null))).toBe(glb);
  });

  it('tells a sibling reference from an absolute one', () => {
    expect(isRelativeUri('tex/a.png')).toBe(true);
    expect(isRelativeUri('../a.png')).toBe(true);
    expect(isRelativeUri('/etc/passwd')).toBe(false);
    expect(isRelativeUri('file:///etc/passwd')).toBe(false);
    expect(isRelativeUri('//host/a.png')).toBe(false);
  });
});
