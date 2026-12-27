/**
 * A model's life in the 3D chunk: parse a prepared GLB (src/lib/gltf/prepare.ts) into a three.js scene, measure
 * it, frame it, and release everything it put on the GPU.
 *
 *  - Parsing: GLTFLoader over the bytes (no URL, no request). Pictures load through TextureLoader (an <img> on a
 *    blob: URL, which `img-src` allows) instead of the loader's default ImageBitmapLoader, which `fetch`es the blob:
 *    URL and so needs `connect-src blob:`; the CSP keeps that closed.
 *  - Measuring: triangles, vertices, draw calls (one per mesh, or per material group of a multi-material mesh; an
 *    instanced mesh draws all its copies at once), materials,
 *    textures and the largest texture side, for ModelStats and the limits.
 *  - Disposing: every geometry, material and texture under the root, and skeletons' bone textures. A parsed model
 *    is never handed to @react-three/fiber to own (`<primitive dispose={null}>`): ModelViewerView disposes it when
 *    the file changes or the view unmounts.
 */
import {
  Box3,
  DoubleSide,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  SkinnedMesh,
  Sphere,
  Texture,
  TextureLoader,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import type { ModelFormat, ModelStatsData, Scene3DView, Vec3 } from '../../types.ts';

/** Parses a self-contained GLB into a scene graph. */
export async function parseModel(glb: Uint8Array<ArrayBuffer>): Promise<Object3D> {
  const loader = new GLTFLoader().register((parser) => {
    parser.textureLoader = new TextureLoader(parser.options.manager);
    return { name: 'csp-texture-loader' };
  });
  const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  const gltf = await loader.parseAsync(buffer, '');
  return gltf.scene;
}

/** A mesh format with no materials of its own to speak of (the viewer's neutral one is used). */
export type MeshFormat = Exclude<ModelFormat, 'glb' | 'gltf'>;

/** Open surfaces are common in these files, so both sides draw. Normals are made when the file has none. */
function surface(geometry: BufferGeometry): Mesh {
  if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
  const painted = geometry.hasAttribute('color');
  return new Mesh(
    geometry,
    new MeshStandardMaterial({ roughness: 0.6, metalness: 0.1, side: DoubleSide, vertexColors: painted }),
  );
}

/** Parses an OBJ, STL or PLY file into a scene graph (the loaders read the bytes in memory; no request). */
export function parseMesh(format: MeshFormat, bytes: Uint8Array<ArrayBuffer>): Object3D {
  if (format === 'obj') {
    const group = new OBJLoader().parse(new TextDecoder().decode(bytes));
    group.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const mesh = object as Mesh;
      if (!mesh.geometry.hasAttribute('normal')) mesh.geometry.computeVertexNormals();
      for (const material of materialsOf(mesh)) material.side = DoubleSide;
    });
    return group;
  }
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  return surface(format === 'stl' ? new STLLoader().parse(buffer) : new PLYLoader().parse(buffer));
}

const meshesOf = (root: Object3D): Mesh[] => {
  const meshes: Mesh[] = [];
  root.traverse((object) => {
    if (object instanceof Mesh) meshes.push(object as Mesh);
  });
  return meshes;
};

const materialsOf = (mesh: Mesh): Material[] => (Array.isArray(mesh.material) ? mesh.material : [mesh.material]);

/** The textures a material samples (any property holding a texture: maps, normal maps, environment maps…). */
function texturesOf(material: Material): Texture[] {
  return Object.values(material).filter((value): value is Texture => value instanceof Texture);
}

function textureSide(texture: Texture): number {
  const image = texture.image as { width?: number; height?: number } | null | undefined;
  return Math.max(image?.width ?? 0, image?.height ?? 0);
}

export interface ModelMeasure extends ModelStatsData {
  /** The largest texture side in pixels (0 without textures). */
  readonly largestTexture: number;
}

/** The model's figures (`bytes`: the file's size, passed through). */
export function measureModel(root: Object3D, bytes: number): ModelMeasure {
  let triangles = 0;
  let vertices = 0;
  let drawCalls = 0;
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  for (const mesh of meshesOf(root)) {
    const geometry: BufferGeometry = mesh.geometry;
    const position = geometry.getAttribute('position');
    const instances = mesh instanceof InstancedMesh ? mesh.count : 1;
    const indices = geometry.index === null ? position.count : geometry.index.count;
    triangles += Math.floor(indices / 3) * instances;
    vertices += position.count * instances;
    // One call per material group of a multi-material mesh (one material ignores the groups); an instanced mesh
    // draws all its copies in those calls.
    drawCalls += Array.isArray(mesh.material) ? Math.max(1, geometry.groups.length) : 1;
    for (const material of materialsOf(mesh)) {
      materials.add(material);
      for (const texture of texturesOf(material)) textures.add(texture);
    }
  }
  const largestTexture = Math.max(0, ...[...textures].map(textureSide));
  return {
    triangles,
    vertices,
    drawCalls,
    materials: materials.size,
    textures: textures.size,
    bytes,
    largestTexture,
  };
}

/** Releases every GPU resource under `root`: geometries, materials, their textures, skeletons' bone textures. */
export function disposeObject(root: Object3D): void {
  const materials = new Set<Material>();
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const mesh = object as Mesh;
    mesh.geometry.dispose();
    for (const material of materialsOf(mesh)) materials.add(material);
    if (object instanceof SkinnedMesh) object.skeleton.dispose();
  });
  for (const material of materials) {
    for (const texture of texturesOf(material)) texture.dispose();
    material.dispose();
  }
}

/** Turns every material's wireframe on or off. */
export function setWireframe(root: Object3D, on: boolean): void {
  for (const mesh of meshesOf(root)) {
    for (const material of materialsOf(mesh)) {
      if ('wireframe' in material) (material as Material & { wireframe: boolean }).wireframe = on;
    }
  }
}

export interface ModelFrame {
  /** The home view: the whole model in sight, from the front, above and to the side. */
  readonly view: Scene3DView;
  /** Where the floor grid goes: under the model's centre, at its lowest point. */
  readonly floor: Vec3;
  /** A grid side that covers the model with room around it (a round number of units). */
  readonly gridSize: number;
}

/** The direction the home view looks from (front, a little to the side, a little above). */
const VIEW_DIRECTION = new Vector3(0.55, 0.45, 1).normalize();
const FIT_MARGIN = 1.15;

/** The model framed for a camera with a vertical field of view of `fovDegrees`. */
export function frameModel(root: Object3D, fovDegrees: number): ModelFrame {
  const box = new Box3().setFromObject(root);
  const sphere = box.isEmpty() ? new Sphere(new Vector3(), 1) : box.getBoundingSphere(new Sphere());
  const radius = sphere.radius > 0 ? sphere.radius : 1;
  const distance = (radius / Math.sin((fovDegrees * Math.PI) / 360)) * FIT_MARGIN;
  const position = sphere.center.clone().add(VIEW_DIRECTION.clone().multiplyScalar(distance));
  const floorY = box.isEmpty() ? 0 : box.min.y;
  const magnitude = 10 ** Math.floor(Math.log10(radius * 4));
  return {
    view: {
      position: [position.x, position.y, position.z],
      target: [sphere.center.x, sphere.center.y, sphere.center.z],
      minDistance: radius * 0.3,
      maxDistance: distance * 5,
    },
    floor: [sphere.center.x, floorY, sphere.center.z],
    gridSize: Math.ceil((radius * 4) / magnitude) * magnitude,
  };
}
