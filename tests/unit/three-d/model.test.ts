/**
 * The 3D chunk's model glue (packages/ui/src/ThreeD/ModelViewer/model.ts) on the generated sample lamp: parsing a prepared
 * GLB, its figures, the framing, wireframe, and that disposing releases every geometry, material and texture
 * (three.js reports each release as a `dispose` event; the renderer frees the GPU memory on it).
 */
import { describe, expect, it } from 'vitest';
import { BoxGeometry, Mesh, MeshStandardMaterial, Object3D, Texture, type Material } from 'three';
import { prepareModel } from '../../../src/lib/gltf/prepare.ts';
import { sampleLampGlb } from '../../../src/mocks/models.ts';
import {
  disposeObject,
  frameModel,
  measureModel,
  parseModel,
  setWireframe,
} from '@cuckcode/ui/internal/ThreeD/ModelViewer/model.ts';

async function lamp(): Promise<Object3D> {
  const prepared = prepareModel(sampleLampGlb());
  if (!prepared.ok) throw new Error(prepared.refusal);
  return parseModel(prepared.glb);
}

const meshes = (root: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof Mesh) out.push(object as Mesh);
  });
  return out;
};

describe('the sample lamp', () => {
  it('parses into four meshes with four materials, measured like the estimate', async () => {
    const root = await lamp();
    const prepared = prepareModel(sampleLampGlb());
    if (!prepared.ok) throw new Error(prepared.refusal);
    const stats = measureModel(root, 1234);
    expect(stats).toMatchObject({ drawCalls: 4, materials: 4, textures: 0, bytes: 1234, largestTexture: 0 });
    expect(stats.triangles).toBe(prepared.estimate.triangles);
    expect(stats.vertices).toBeGreaterThan(0);
    expect(meshes(root)).toHaveLength(4);
  });

  it('is framed so the whole lamp fits, the floor grid at its foot', async () => {
    const frame = frameModel(await lamp(), 45);
    const [px, py, pz] = frame.view.position;
    const [tx, ty, tz] = frame.view.target;
    const distance = Math.hypot(px - tx, py - ty, pz - tz);
    // The lamp is about 1.6 units tall: its bounding sphere's radius is near 0.8.
    expect(ty).toBeGreaterThan(0.6);
    expect(ty).toBeLessThan(0.8);
    expect(distance).toBeGreaterThan(2);
    expect(frame.view.minDistance).toBeLessThan(distance);
    expect(frame.view.maxDistance).toBeGreaterThan(distance);
    expect(frame.floor[1]).toBeCloseTo(0, 5);
    expect(frame.gridSize).toBeGreaterThanOrEqual(3);
  });

  it('turns wireframe on and off on every material', async () => {
    const root = await lamp();
    setWireframe(root, true);
    const all = meshes(root).flatMap(
      (mesh): MeshStandardMaterial[] => [mesh.material].flat() as MeshStandardMaterial[],
    );
    expect(all.every((material) => material.wireframe)).toBe(true);
    setWireframe(root, false);
    expect(all.some((material) => material.wireframe)).toBe(false);
  });

  it('releases every geometry and material on dispose', async () => {
    const root = await lamp();
    const released = new Set<unknown>();
    const watch = (resource: { addEventListener: (type: 'dispose', listener: () => void) => void }): void => {
      resource.addEventListener('dispose', () => released.add(resource));
    };
    const resources = meshes(root).flatMap((mesh) => {
      const materials: Material[] = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      return [mesh.geometry, ...materials];
    });
    for (const resource of resources) watch(resource);
    disposeObject(root);
    expect(released.size).toBe(new Set(resources).size);
  });
});

describe('disposeObject', () => {
  it('releases textures a material samples, and a material shared by meshes once', () => {
    const map = new Texture();
    const material = new MeshStandardMaterial({ map });
    const root = new Object3D();
    root.add(new Mesh(new BoxGeometry(), material), new Mesh(new BoxGeometry(), material));
    let materialReleases = 0;
    let textureReleased = false;
    material.addEventListener('dispose', () => {
      materialReleases += 1;
    });
    map.addEventListener('dispose', () => {
      textureReleased = true;
    });
    disposeObject(root);
    expect(materialReleases).toBe(1);
    expect(textureReleased).toBe(true);
  });
});

describe('measureModel', () => {
  it('counts textures and the largest side, for the texture limit', () => {
    const map = new Texture({ width: 8192, height: 512 } as unknown as HTMLImageElement);
    const root = new Object3D();
    root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial({ map })));
    expect(measureModel(root, 0)).toMatchObject({ textures: 1, largestTexture: 8192, triangles: 12, drawCalls: 1 });
  });
});
