/**
 * Generated sample 3D models for the mock's model proxy (`proxyModel`): a desk lamp built from a few procedural
 * shapes (a base, a stem, a shade and a bulb, four materials), written as a GLB from scratch, so nothing
 * third-party is shipped and the bytes are the same on every run. Pure TypeScript (no DOM): it runs in api.worker
 * and in the tests. `empty` is a valid GLB with nothing in it (the viewer's empty state).
 */
import { packGlb, type GltfJson } from '../lib/gltf/glb.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

/** glTF component types and buffer targets. */
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

interface Shape {
  readonly positions: number[];
  readonly normals: number[];
  readonly indices: number[];
}

const emptyShape = (): Shape => ({ positions: [], normals: [], indices: [] });

/**
 * A frustum along +y from 0 to `height` (radius `bottom` → `top`, a cylinder when equal, `segments` around), with
 * flat caps unless `open`. Side normals lean with the slope.
 */
function frustum(bottom: number, top: number, height: number, segments: number, open = false): Shape {
  const shape = emptyShape();
  const slope = Math.hypot(height, bottom - top);
  for (let index = 0; index <= segments; index += 1) {
    const angle = (index / segments) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const normal = [(cos * height) / slope, (bottom - top) / slope, (sin * height) / slope];
    shape.positions.push(cos * bottom, 0, sin * bottom, cos * top, height, sin * top);
    shape.normals.push(...normal, ...normal);
    if (index < segments) {
      const a = index * 2;
      shape.indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  if (!open) {
    for (const [y, radius, up] of [
      [0, bottom, -1],
      [height, top, 1],
    ] as const) {
      const center = shape.positions.length / 3;
      shape.positions.push(0, y, 0);
      shape.normals.push(0, up, 0);
      for (let index = 0; index <= segments; index += 1) {
        const angle = (index / segments) * Math.PI * 2;
        shape.positions.push(Math.cos(angle) * radius, y, Math.sin(angle) * radius);
        shape.normals.push(0, up, 0);
        if (index < segments) {
          const a = center + 1 + index;
          if (up > 0) shape.indices.push(center, a + 1, a);
          else shape.indices.push(center, a, a + 1);
        }
      }
    }
  }
  return shape;
}

/** A UV sphere of `radius` around the origin. */
function sphere(radius: number, around: number, down: number): Shape {
  const shape = emptyShape();
  for (let row = 0; row <= down; row += 1) {
    const polar = (row / down) * Math.PI;
    for (let column = 0; column <= around; column += 1) {
      const azimuth = (column / around) * Math.PI * 2;
      const normal = [Math.sin(polar) * Math.cos(azimuth), Math.cos(polar), Math.sin(polar) * Math.sin(azimuth)];
      shape.positions.push(...normal.map((value) => value * radius));
      shape.normals.push(...normal);
      if (row < down && column < around) {
        const a = row * (around + 1) + column;
        const b = a + around + 1;
        shape.indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  return shape;
}

/** Writes accessors into one binary buffer while the JSON is assembled. */
class GlbWriter {
  private readonly chunks: Uint8Array[] = [];
  private length = 0;
  readonly bufferViews: { buffer: 0; byteOffset: number; byteLength: number; target: number }[] = [];
  readonly accessors: { readonly count: number; readonly [key: string]: unknown }[] = [];

  private view(bytes: Uint8Array, target: number): number {
    const padding = (4 - (this.length % 4)) % 4;
    if (padding > 0) this.chunks.push(new Uint8Array(padding));
    this.length += padding;
    this.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.byteLength, target });
    this.chunks.push(bytes);
    this.length += bytes.byteLength;
    return this.bufferViews.length - 1;
  }

  vec3(values: readonly number[], bounds: boolean): number {
    const data = new Float32Array(values);
    const view = this.view(new Uint8Array(data.buffer), ARRAY_BUFFER);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let index = 0; index < data.length; index += 1) {
      const axis = index % 3;
      const value = data[index] ?? 0;
      min[axis] = Math.min(min[axis] ?? value, value);
      max[axis] = Math.max(max[axis] ?? value, value);
    }
    this.accessors.push({
      bufferView: view,
      componentType: FLOAT,
      count: data.length / 3,
      type: 'VEC3',
      ...(bounds ? { min, max } : {}),
    });
    return this.accessors.length - 1;
  }

  indices(values: readonly number[]): number {
    const data = new Uint16Array(values);
    const view = this.view(new Uint8Array(data.buffer), ELEMENT_ARRAY_BUFFER);
    this.accessors.push({ bufferView: view, componentType: UNSIGNED_SHORT, count: data.length, type: 'SCALAR' });
    return this.accessors.length - 1;
  }

  bin(): Uint8Array {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }
}

interface Part {
  readonly name: string;
  readonly shape: Shape;
  readonly material: number;
  readonly y: number;
}

/** The lamp's materials (glTF PBR, linear colours). */
const MATERIALS = [
  {
    name: 'Graphite',
    pbrMetallicRoughness: { baseColorFactor: [0.05, 0.055, 0.065, 1], metallicFactor: 0.2, roughnessFactor: 0.6 },
  },
  {
    name: 'Brass',
    pbrMetallicRoughness: { baseColorFactor: [0.75, 0.5, 0.2, 1], metallicFactor: 1, roughnessFactor: 0.35 },
  },
  {
    name: 'Linen',
    doubleSided: true,
    pbrMetallicRoughness: { baseColorFactor: [0.85, 0.8, 0.68, 1], metallicFactor: 0, roughnessFactor: 0.85 },
  },
  {
    name: 'Bulb',
    emissiveFactor: [1, 0.85, 0.6],
    pbrMetallicRoughness: { baseColorFactor: [1, 0.95, 0.85, 1], metallicFactor: 0, roughnessFactor: 0.2 },
  },
];

/** The sample desk lamp as a GLB (about 1.6 units tall, standing on y = 0). */
export function sampleLampGlb(): Uint8Array<ArrayBuffer> {
  const parts: readonly Part[] = [
    { name: 'Base', shape: frustum(0.55, 0.5, 0.1, 40), material: 0, y: 0 },
    { name: 'Stem', shape: frustum(0.045, 0.045, 1.1, 16), material: 1, y: 0.1 },
    { name: 'Shade', shape: frustum(0.55, 0.22, 0.45, 40, true), material: 2, y: 1.1 },
    { name: 'Bulb', shape: sphere(0.12, 20, 12), material: 3, y: 1.22 },
  ];
  const writer = new GlbWriter();
  const meshes = parts.map((part) => ({
    name: part.name,
    primitives: [
      {
        attributes: {
          POSITION: writer.vec3(part.shape.positions, true),
          NORMAL: writer.vec3(part.shape.normals, false),
        },
        indices: writer.indices(part.shape.indices),
        material: part.material,
      },
    ],
  }));
  const bin = writer.bin();
  const json: GltfJson = {
    asset: { version: '2.0', generator: 'template mock (src/mocks/models.ts)' },
    scene: 0,
    scenes: [{ name: 'Desk lamp', nodes: parts.map((_part, index) => index) }],
    nodes: parts.map((part, index) => ({ name: part.name, mesh: index, translation: [0, part.y, 0] })),
    meshes,
    materials: MATERIALS,
    accessors: writer.accessors,
    bufferViews: writer.bufferViews,
    buffers: [{ byteLength: bin.byteLength }],
  };
  return packGlb(json, bin);
}

/** A valid GLB with an empty scene: nothing to draw. */
export function emptyModelGlb(): Uint8Array<ArrayBuffer> {
  return packGlb({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [] }] }, null);
}

/** The media type of a GLB (what the model proxy answers). */
export const GLB_TYPE = 'model/gltf-binary';

/** What the model proxy answers per variant: `sample` the desk lamp, `empty` an empty scene. */
export interface MockModel {
  readonly mimeType: typeof GLB_TYPE;
  readonly model: 'sample' | 'empty';
}

/** The model proxy's variants (`proxyModel`, capability `threeD`): every URL answers the sample lamp. */
export function createModelMocks() {
  return {
    proxyModel: {
      populated: { mimeType: GLB_TYPE, model: 'sample' },
      empty: { mimeType: GLB_TYPE, model: 'empty' },
      error: apiError('not_found', 'The remote model could not be fetched.', 'mock-req-proxy-model', false),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<MockModel>,
  };
}
