/**
 * Scene3D with the real engine (three.js + @react-three/fiber, WebGL in the browser):
 *  - it mounts and draws a frame: the shape at the centre is painted, not the background;
 *  - the keys move the camera, Home brings it back;
 *  - unmounting releases the WebGL context: after many mount/unmount cycles every context made is lost (released),
 *    so views never pile up contexts (browsers cap them near 16);
 *  - a context the GPU drops (its `webglcontextlost` event) pauses the view: the fallback with Reload view, which
 *    mounts a fresh canvas; a context the browser restores (WEBGL_lose_context's loss, then restore) takes the
 *    fallback away and the view draws again on the same canvas;
 *  - without WebGL it shows the fallback and makes no canvas.
 * The drawing tests need an engine whose WebGL survives a draw call: the EL9 host's headless Chromium (SwiftShader)
 * loses its context on the first draw of any program, three.js or not, so there they skip and say why; the
 * Playwright image draws (`docker/playwright/run.sh vitest` with BROWSERS=chromium runs them).
 */
import 'virtual:brand-tokens.css';
import '../../styles/index.css';
import { useFrame, useThree } from '@react-three/fiber';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../../../src/copy/index.ts';
import { useScene3DPalette } from '../lib/palette.ts';
import { resetWebGLSupport } from '../lib/webgl.ts';
import { Scene3D } from './Scene3D.tsx';

/**
 * Whether this engine's WebGL survives a draw that reaches the screen: one triangle on a throwaway canvas in the
 * page (a detached canvas is never composited, and the host loses its context only once a drawn canvas is
 * presented), then a few frames and a pause.
 */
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
  'this engine’s headless WebGL loses its context on a draw (the EL9 host); the Playwright image runs it';
let drawable = false;

beforeAll(async () => {
  drawable = await canDraw();
});

afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
  resetWebGLSupport();
});

const LABEL = t('gallery.threeD.scene3D.label');

interface Probe {
  center: [number, number, number, number] | null;
  background: string | null;
  camera: [number, number, number] | null;
  frames: number;
  readonly contexts: WebGLRenderingContext[];
}

interface Sample {
  readonly center: [number, number, number, number];
  readonly background: string;
  readonly camera: [number, number, number];
  readonly context: WebGLRenderingContext;
}

/** A box at the origin, and a probe that reads the drawn centre pixel and the camera after each frame. */
function Content({ onFrame }: { readonly onFrame: (sample: Sample) => void }) {
  const palette = useScene3DPalette();
  const get = useThree((state) => state.get);
  useFrame(() => {
    const { gl, scene, camera } = get();
    gl.render(scene, camera);
    const context = gl.getContext();
    const pixel = new Uint8Array(4);
    context.readPixels(
      Math.floor(context.drawingBufferWidth / 2),
      Math.floor(context.drawingBufferHeight / 2),
      1,
      1,
      context.RGBA,
      context.UNSIGNED_BYTE,
      pixel,
    );
    onFrame({
      center: [pixel[0] ?? 0, pixel[1] ?? 0, pixel[2] ?? 0, pixel[3] ?? 0],
      background: palette.background,
      camera: [camera.position.x, camera.position.y, camera.position.z],
      context,
    });
  }, 1);
  return (
    <mesh>
      <boxGeometry args={[1.5, 1.5, 1.5]} />
      <meshBasicMaterial color={palette.series1} />
    </mesh>
  );
}

function newProbe(): Probe & { readonly onFrame: (sample: Sample) => void } {
  const probe: Probe = { center: null, background: null, camera: null, frames: 0, contexts: [] };
  return Object.assign(probe, {
    onFrame: (sample: Sample) => {
      probe.center = sample.center;
      probe.background = sample.background;
      probe.camera = sample.camera;
      probe.frames += 1;
      if (!probe.contexts.includes(sample.context)) probe.contexts.push(sample.context);
    },
  });
}

function hex(rgb: readonly number[]): string {
  return `#${rgb
    .slice(0, 3)
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
}

describe('Scene3D in a real engine', () => {
  it('draws a frame: the shape at the centre, not the background', async (ctx) => {
    if (!drawable) ctx.skip(CANNOT_DRAW);
    const probe = newProbe();
    const screen = await render(
      <Scene3D label={LABEL} view={{ position: [0, 0, 4], target: [0, 0, 0] }}>
        <Content onFrame={probe.onFrame} />
      </Scene3D>,
    );
    await expect.poll(() => probe.frames, { timeout: 20_000 }).toBeGreaterThan(0);
    expect(screen.container.querySelector('canvas')).not.toBeNull();
    expect(probe.center).not.toBeNull();
    expect(hex(probe.center ?? [])).not.toBe(probe.background);
    expect(probe.center?.[3]).toBe(255);
  });

  it('turns with the keys and goes home with Home', async (ctx) => {
    if (!drawable) ctx.skip(CANNOT_DRAW);
    const probe = newProbe();
    const screen = await render(
      <Scene3D label={LABEL} view={{ position: [0, 0, 4], target: [0, 0, 0] }}>
        <Content onFrame={probe.onFrame} />
      </Scene3D>,
    );
    await expect.poll(() => probe.frames, { timeout: 20_000 }).toBeGreaterThan(0);
    const surface = screen.getByRole('application', { name: LABEL });
    await expect.element(surface).toHaveAccessibleDescription(t('ui.threeD.scene.keys'));
    (surface.element() as HTMLElement).focus();
    await userEvent.keyboard('{ArrowRight}');
    await expect.poll(() => Math.abs(probe.camera?.[0] ?? 0)).toBeGreaterThan(0.5);
    await userEvent.keyboard('{Home}');
    await expect.poll(() => Math.abs(probe.camera?.[0] ?? 1), { timeout: 5_000 }).toBeLessThan(0.01);
    await expect
      .element(screen.getByRole('button', { name: t('ui.threeD.scene.resetView') }))
      .not.toHaveAttribute('aria-disabled', 'true');
  });

  it('releases its WebGL context on unmount: no context outlives its view after many cycles', async (ctx) => {
    if (!drawable) ctx.skip(CANNOT_DRAW);
    const contexts: WebGLRenderingContext[] = [];
    const cycles = 20;
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      const probe = newProbe();
      const screen = await render(
        <Scene3D label={LABEL}>
          <Content onFrame={probe.onFrame} />
        </Scene3D>,
      );
      await expect.poll(() => probe.frames, { timeout: 20_000 }).toBeGreaterThan(0);
      contexts.push(...probe.contexts);
      await screen.unmount();
      await expect.poll(() => contexts.every((context) => context.isContextLost()), { timeout: 5_000 }).toBe(true);
    }
    expect(contexts.length).toBeGreaterThanOrEqual(cycles);
  });

  it('shows Reload view when the GPU drops the context, and starts a fresh canvas', async (ctx) => {
    if (!drawable) ctx.skip(CANNOT_DRAW);
    const probe = newProbe();
    const screen = await render(
      <Scene3D label={LABEL}>
        <Content onFrame={probe.onFrame} />
      </Scene3D>,
    );
    await expect.poll(() => probe.frames, { timeout: 20_000 }).toBeGreaterThan(0);
    // The browser's own loss event (a forced WEBGL_lose_context also blocks the next context in headless Chromium,
    // which would test the engine rather than the view).
    screen.container.querySelector('canvas')?.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    const reload = screen.getByRole('button', { name: t('ui.threeD.fallback.retry') });
    await expect.element(reload).toBeVisible();
    await expect.element(screen.getByText(t('ui.threeD.fallback.lost.title'))).toBeVisible();
    await reload.click();
    // A fresh canvas in the view again (whether this engine grants a context right after a loss is its own matter).
    await expect.poll(() => screen.container.querySelector('[data-ui="scene-3d-surface"] canvas')).not.toBeNull();
    await expect.element(screen.getByText(t('ui.threeD.fallback.lost.title'))).not.toBeInTheDocument();
  });

  it('pauses while its context is lost and draws again once the browser restores it', async (ctx) => {
    if (!drawable) ctx.skip(CANNOT_DRAW);
    const probe = newProbe();
    const screen = await render(
      <Scene3D label={LABEL} view={{ position: [0, 0, 4], target: [0, 0, 0] }}>
        <Content onFrame={probe.onFrame} />
      </Scene3D>,
    );
    await expect.poll(() => probe.frames, { timeout: 20_000 }).toBeGreaterThan(0);
    const canvas = screen.container.querySelector('canvas');
    const context = probe.contexts[0];
    const lose = context?.getExtension('WEBGL_lose_context');
    if (canvas === null || lose === undefined || lose === null) throw new Error('no canvas or WEBGL_lose_context');

    lose.loseContext();
    await expect.element(screen.getByText(t('ui.threeD.fallback.lost.title'))).toBeVisible();
    await expect.element(screen.getByRole('button', { name: t('ui.threeD.fallback.retry') })).toBeVisible();
    // The surface is out of reach while paused; the canvas stays, so the browser can give its context back.
    await expect.element(screen.getByRole('application', { name: LABEL })).not.toBeInTheDocument();
    expect(screen.container.querySelector('canvas')).toBe(canvas);
    const framesWhileLost = probe.frames;

    lose.restoreContext();
    await expect.element(screen.getByText(t('ui.threeD.fallback.lost.title'))).not.toBeInTheDocument();
    await expect.element(screen.getByRole('application', { name: LABEL })).toBeVisible();
    await expect.poll(() => probe.frames, { timeout: 20_000 }).toBeGreaterThan(framesWhileLost);
    expect(context?.isContextLost()).toBe(false);
    expect(screen.container.querySelector('canvas')).toBe(canvas);
    expect(hex(probe.center ?? [])).not.toBe(probe.background);
  });

  it('without WebGL shows the fallback and makes no canvas', async () => {
    resetWebGLSupport();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    const screen = await render(<Scene3D label={LABEL} />);
    await expect.element(screen.getByText(t('ui.threeD.fallback.unavailable.title'))).toBeVisible();
    expect(screen.container.querySelector('canvas')).toBeNull();
  });
});
