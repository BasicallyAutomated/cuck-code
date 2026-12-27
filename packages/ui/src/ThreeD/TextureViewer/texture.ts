/**
 * A game texture's life in the 3D chunk: decode DDS, TGA, Radiance HDR or OpenEXR bytes with three's loaders into
 * a texture (no request, no URL), measure it, and release it.
 *
 *  - DDS: DXT/BC compressed or plain RGBA, with its mipmaps; a compressed one needs the GPU's own S3TC/BC support
 *    (desktop GPUs have it; a GPU without it draws the plane empty, which is the known gap).
 *  - TGA: decoded to RGBA pixels on the CPU. HDR and EXR: float pixels, drawn as they are (values above 1 clip).
 *  - Skipped on purpose: KTX2 (its Basis transcoder is WebAssembly in a worker, which the CSP does not allow).
 */
import {
  CompressedTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  SRGBColorSpace,
  type CompressedPixelFormat,
  type Texture,
} from 'three';
import { DDSLoader } from 'three/addons/loaders/DDSLoader.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { TGALoader } from 'three/addons/loaders/TGALoader.js';
import type { TextureFormat } from '../../types.ts';

export interface DecodedTexture {
  readonly texture: Texture;
  readonly width: number;
  readonly height: number;
  /** Mip levels the file holds (1 without). */
  readonly mipmaps: number;
}

export function decodeTexture(format: TextureFormat, bytes: Uint8Array<ArrayBuffer>): DecodedTexture {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (format === 'dds') {
    const dds = new DDSLoader().parse(buffer, true);
    if (dds.isCubemap || dds.mipmaps.length === 0) throw new Error('unsupported dds');
    const texture = new CompressedTexture(dds.mipmaps, dds.width, dds.height, dds.format as CompressedPixelFormat);
    texture.minFilter = dds.mipmaps.length === 1 ? LinearFilter : LinearMipmapLinearFilter;
    texture.colorSpace = SRGBColorSpace;
    texture.needsUpdate = true;
    return { texture, width: dds.width, height: dds.height, mipmaps: dds.mipmaps.length };
  }
  // The loaders' own decode-and-configure step (row order, colour space, filters), from bytes already in memory.
  const loader = format === 'tga' ? new TGALoader() : format === 'hdr' ? new HDRLoader() : new EXRLoader();
  const texture = loader.createDataTexture(buffer);
  const { width, height } = texture.image;
  if (width <= 0 || height <= 0) throw new Error('no pixels');
  return { texture, width, height, mipmaps: 1 };
}
