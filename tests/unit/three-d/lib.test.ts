/**
 * The 3D views' light helpers (no 3D code): the WebGL probe, the palette's blending of translucent tokens, duration
 * tokens, and the camera's home view.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flattenPalette, SCENE_PALETTE } from '@cuckcode/ui/internal/ThreeD/lib/palette.ts';
import { readDurationMs } from '@cuckcode/ui/internal/ThreeD/lib/motion.ts';
import { resetWebGLSupport, webglSupport } from '@cuckcode/ui/internal/ThreeD/lib/webgl.ts';
import { homeView } from '@cuckcode/ui/internal/ThreeD/Scene3D/home-view.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  resetWebGLSupport();
});

describe('webglSupport', () => {
  it('is unavailable without the WebGL context types (jsdom), without touching a canvas', () => {
    const create = vi.spyOn(document, 'createElement');
    expect(webglSupport()).toBe('unavailable');
    expect(create).not.toHaveBeenCalledWith('canvas');
    create.mockRestore();
  });

  it('probes once, never forces a context loss, and remembers the answer', () => {
    vi.stubGlobal('WebGL2RenderingContext', vi.fn());
    const loseContext = vi.fn();
    const context = { getExtension: vi.fn(() => ({ loseContext })) };
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => context as unknown as RenderingContext);
    expect(webglSupport()).toBe('available');
    expect(webglSupport()).toBe('available');
    expect(getContext).toHaveBeenCalledOnce();
    expect(loseContext).not.toHaveBeenCalled();
    getContext.mockRestore();
  });

  it('is unavailable when no context can be made', () => {
    vi.stubGlobal('WebGLRenderingContext', vi.fn());
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null);
    expect(webglSupport()).toBe('unavailable');
    getContext.mockRestore();
  });
});

describe('flattenPalette', () => {
  const opaque = Object.fromEntries(Object.keys(SCENE_PALETTE).map((key) => [key, '#808080'])) as Parameters<
    typeof flattenPalette
  >[0];

  it('blends a translucent token over the background, as the page shows it', () => {
    const palette = flattenPalette({ ...opaque, background: '#ffffff', gridMinor: '#00000080' });
    expect(palette.gridMinor).toBe('#7f7f7f');
    expect(palette.grid).toBe('#808080');
  });

  it('passes through what is not hex', () => {
    expect(flattenPalette({ ...opaque, accent: 'oklch(0.5 0.1 200)' }).accent).toBe('oklch(0.5 0.1 200)');
  });
});

describe('readDurationMs', () => {
  it('reads ms and s, and 0 for nothing', () => {
    const element = document.createElement('div');
    document.body.append(element);
    element.style.setProperty('--duration-a', '150ms');
    element.style.setProperty('--duration-b', '0.4s');
    expect(readDurationMs(element, '--duration-a')).toBe(150);
    expect(readDurationMs(element, '--duration-b')).toBe(400);
    expect(readDurationMs(element, '--duration-none')).toBe(0);
    element.remove();
  });
});

describe('homeView', () => {
  it('fills in zoom limits and clipping planes from the distance', () => {
    const home = homeView({ position: [0, 0, 10], target: [0, 0, 0] });
    expect(home.minDistance).toBeCloseTo(2.5);
    expect(home.maxDistance).toBeCloseTo(60);
    expect(home.near).toBeLessThan(home.minDistance);
    expect(home.far).toBeGreaterThan(home.maxDistance);
    const custom = homeView({ position: [0, 0, 10], target: [0, 0, 0], minDistance: 4, maxDistance: 2 });
    expect(custom.maxDistance).toBe(4);
  });
});
