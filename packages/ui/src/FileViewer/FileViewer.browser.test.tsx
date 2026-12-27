/**
 * FileViewer in a real engine: each kind of file is opened and SEEN.
 *  - a PNG decodes (its natural size is shown), a WAV and a WebM reach `loadedmetadata`;
 *  - a GLB, a DDS and a TGA draw: the stage's screenshot holds more than the background (3D needs WebGL that
 *    survives a draw: the EL9 host's headless Chromium (SwiftShader) loses its context, so they skip there and run
 *    on the Playwright image or ci-a);
 *  - a file with no viewer says so and offers Open as text.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../src/copy/index.ts';
import { resetWebGLSupport } from '../ThreeD/lib/webgl.ts';
import { FileViewer } from './FileViewer.tsx';
import { packGlb } from '../lib/gltf/glb.ts';

/** Whether this engine's WebGL survives a draw that reaches the screen (see Scene3D.browser.test.tsx). */
async function canDraw(): Promise<boolean> {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  document.body.append(canvas);
  const gl = canvas.getContext('webgl2');
  if (gl === null) {
    canvas.remove();
    return false;
  }
  const shader = (type: number, source: string): WebGLShader => {
    const created = gl.createShader(type);
    if (created === null) throw new Error('no shader');
    gl.shaderSource(created, source);
    gl.compileShader(created);
    return created;
  };
  const program = gl.createProgram();
  gl.attachShader(
    program,
    shader(gl.VERTEX_SHADER, '#version 300 es\nin vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'),
  );
  gl.attachShader(
    program,
    shader(gl.FRAGMENT_SHADER, '#version 300 es\nprecision mediump float;out vec4 c;void main(){c=vec4(1.);}'),
  );
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.finish();
  for (let frame = 0; frame < 3; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const survived = !gl.isContextLost();
  canvas.remove();
  return survived;
}

const CANNOT_DRAW =
  'this engine’s headless WebGL loses its context on a draw (the EL9 host); ci-a or the Playwright image run it';
let drawable = false;
beforeAll(async () => {
  drawable = await canDraw();
});
afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
  resetWebGLSupport();
});

// ── Fixtures: tiny files built here, so no binary lives in the tree ──────────────────────────────────────────────
// A PNG (drawn on a canvas), a WAV, a GLB (one red triangle), an uncompressed DDS and a TGA, and a 0.5 s VP8 WebM (the
// one file kept as base64: 662 bytes, `ffmpeg -f lavfi -i color=c=0x3060c0:s=64x48:d=0.5:r=10 -c:v libvpx -b:v 20k -an`).

const TINY_WEBM_BASE64 =
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAJmEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEjTbuMU6uEHFO7a1OsggJQ7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDNXQYxMYXZmNjEuNy4xMDNEiYhAf0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIpe5rNJ61JRycgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QF9eEA4JCwgUC6gTCagQJVsIRVuYEBElTDZ/tzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAzc3PWY8CLY8WIpe5rNJ61JRxnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMSBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjUwMDAwMDAwMAAfQ7Z1QKfngQCjwoEAAIBQAwCdASpAADAAAEcIhYWIhYSIAgICdaoD+AIHCNVnmY830gD++nlf/6nT+p0/qdP/qdP/3IB7IB7IB+/cAKOWgQBkANEBAAEQEAAYABhYL/QACIwAAKOWgQDIANEBAAEQEAAYABhYL/QACIwAAKOWgQEsANEBAAEQEAAYABhYL/QACIwAAKOWgQGQANEBAAEQEAAYABhYL/QACIwAABxTu2uRu4+zgQC3iveBAfGCAaPwgQM=';

function bytesFromBase64(base64: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let at = 0; at < raw.length; at += 1) bytes[at] = raw.charCodeAt(at);
  return bytes;
}

/** A 16×8 PNG, half blue and half orange (so a draw is told from an empty box). */
function tinyPng(): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 8;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('no 2d context');
  context.fillStyle = 'blue';
  context.fillRect(0, 0, 8, 8);
  context.fillStyle = 'orange';
  context.fillRect(8, 0, 8, 8);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob === null) reject(new Error('no png'));
      else resolve(blob);
    }, 'image/png');
  });
}

/** 0.25 s of an 8 kHz mono 8-bit WAV tone. */
function tinyWav(): Blob {
  const samples = 2000;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string): void => {
    for (let index = 0; index < value.length; index += 1) bytes[at + index] = value.charCodeAt(index);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, samples, true);
  for (let index = 0; index < samples; index += 1) bytes[44 + index] = 128 + Math.round(60 * Math.sin(index / 6));
  return new Blob([bytes], { type: 'audio/wav' });
}

/** A GLB holding one big red triangle in the z = 0 plane (three float32 vertices). */
function tinyGlb(): Blob {
  const positions = new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]);
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.9, 0.1, 0.1, 1], metallicFactor: 0 } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1, -1, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36 }],
  };
  return new Blob([packGlb(json, new Uint8Array(positions.buffer))], { type: 'model/gltf-binary' });
}

/** A solid 4×4 uncompressed 32-bit DDS (no mipmaps), orange. */
function tinyDds(): Blob {
  const bytes = new Uint8Array(128 + 4 * 4 * 4);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x20534444, true); // 'DDS '
  view.setUint32(4, 124, true);
  view.setUint32(8, 0x1 | 0x2 | 0x4 | 0x1000 | 0x8, true); // caps, height, width, pixelformat, pitch
  view.setUint32(12, 4, true);
  view.setUint32(16, 4, true);
  view.setUint32(20, 16, true);
  view.setUint32(76, 32, true); // pixel format size
  view.setUint32(80, 0x1 | 0x40, true); // alpha pixels | rgb
  view.setUint32(88, 32, true);
  view.setUint32(92, 0x00ff0000, true);
  view.setUint32(96, 0x0000ff00, true);
  view.setUint32(100, 0x000000ff, true);
  view.setUint32(104, 0xff000000, true);
  view.setUint32(108, 0x1000, true);
  for (let pixel = 0; pixel < 16; pixel += 1) view.setUint32(128 + pixel * 4, 0xffe07020, true); // ARGB
  return new Blob([bytes]);
}

/** A solid 4×4 uncompressed 24-bit TGA, orange. */
function tinyTga(): Blob {
  const bytes = new Uint8Array(18 + 4 * 4 * 3);
  bytes[2] = 2; // uncompressed true-colour
  bytes[12] = 4;
  bytes[14] = 4;
  bytes[16] = 24;
  bytes[17] = 0x20; // top-left origin
  for (let pixel = 0; pixel < 16; pixel += 1) bytes.set([0x20, 0x70, 0xe0], 18 + pixel * 3); // BGR
  return new Blob([bytes]);
}

const serve = (blob: Blob | Promise<Blob>) => () => Promise.resolve(blob);

/** The pixels of the 3D stage as the page shows them (a screenshot, so what the compositor drew, not the buffer). */
async function stagePixels(container: HTMLElement): Promise<Uint8ClampedArray> {
  const stage = container.querySelector('[data-ui="scene-3d-stage"] canvas');
  if (!(stage instanceof HTMLCanvasElement)) throw new Error('no canvas');
  const { page } = await import('vitest/browser');
  const shot = await page.elementLocator(stage).screenshot({ base64: true, save: false });
  // An <img> on the data: URL (`img-src` allows it; a fetch of it would need `connect-src`).
  const image = new Image();
  image.src = `data:image/png;base64,${typeof shot === 'string' ? shot : shot.base64}`;
  await image.decode();
  const copy = document.createElement('canvas');
  copy.width = image.width;
  copy.height = image.height;
  const context = copy.getContext('2d');
  if (context === null) throw new Error('no 2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, copy.width, copy.height).data;
}

/** How many pixels differ from the first (the background corner) by more than a little. */
function differing(pixels: Uint8ClampedArray): number {
  let count = 0;
  const [r = 0, g = 0, b = 0] = pixels;
  for (let at = 0; at < pixels.length; at += 4) {
    const delta =
      Math.abs((pixels[at] ?? 0) - r) + Math.abs((pixels[at + 1] ?? 0) - g) + Math.abs((pixels[at + 2] ?? 0) - b);
    if (delta > 60) count += 1;
  }
  return count;
}

describe('FileViewer in a real engine', () => {
  it('decodes a picture and says its size', async () => {
    const screen = await render(<FileViewer name="art/tiny.png" size={120} load={serve(tinyPng())} />);
    await vi.waitFor(() => {
      const image = screen.container.querySelector('img');
      expect(image?.naturalWidth).toBe(16);
      expect(screen.container.textContent).toContain('16 × 8');
    });
  });

  it('loads an audio file and a video file to their metadata', async () => {
    const audio = await render(<FileViewer name="a.wav" size={2044} load={serve(tinyWav())} />);
    await vi.waitFor(() => {
      const element = audio.container.querySelector('audio');
      expect(element?.readyState).toBeGreaterThanOrEqual(1);
      expect(element?.duration).toBeGreaterThan(0.2);
    });
    await cleanup();
    const video = await render(
      <FileViewer
        name="a.webm"
        size={662}
        load={serve(new Blob([bytesFromBase64(TINY_WEBM_BASE64)], { type: 'video/webm' }))}
      />,
    );
    await vi.waitFor(() => {
      const element = video.container.querySelector('video');
      expect(element?.readyState).toBeGreaterThanOrEqual(1);
      expect(element?.videoWidth).toBe(64);
    });
  });

  it('draws a GLB model', { timeout: 60_000 }, async (ctx) => {
    if (!drawable) ctx.skip(CANNOT_DRAW);
    const screen = await render(<FileViewer name="m/tri.glb" size={300} load={serve(tinyGlb())} />);
    await vi.waitFor(
      async () => {
        expect(differing(await stagePixels(screen.container))).toBeGreaterThan(200);
      },
      { timeout: 40_000, interval: 500 },
    );
    expect(screen.container.textContent).toContain('Triangles');
  });

  const drawsTexture = async (name: string, make: () => Blob): Promise<void> => {
    const screen = await render(<FileViewer name={name} size={200} load={serve(make())} />);
    await vi.waitFor(
      async () => {
        expect(differing(await stagePixels(screen.container))).toBeGreaterThan(200);
      },
      { timeout: 40_000, interval: 500 },
    );
    expect(screen.container.textContent).toContain('4 × 4');
  };

  it('draws a DDS texture', { timeout: 60_000 }, async (ctx) => {
    if (!drawable) ctx.skip(CANNOT_DRAW);
    await drawsTexture('t/tex.dds', tinyDds);
  });

  it('draws a TGA texture', { timeout: 60_000 }, async (ctx) => {
    if (!drawable) ctx.skip(CANNOT_DRAW);
    await drawsTexture('t/tex.tga', tinyTga);
  });

  it('says so for a file with no viewer, and offers Open as text', async () => {
    const onOpenAsText = vi.fn();
    const screen = await render(
      <FileViewer name="data.bin" size={10} load={serve(new Blob())} onOpenAsText={onOpenAsText} />,
    );
    await expect.element(screen.getByText(t('ui.fileViewer.other.title'))).toBeVisible();
    await screen.getByRole('button', { name: t('ui.fileViewer.openAsText') }).click();
    expect(onOpenAsText).toHaveBeenCalledOnce();
  });
});
