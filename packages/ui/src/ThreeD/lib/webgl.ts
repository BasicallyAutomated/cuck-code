/**
 * Whether this device can draw WebGL, asked once per page (light: no 3D code). A 3D view checks it before loading
 * its engine chunk, so a device without WebGL shows the fallback (Scene3DFallback) without downloading three.js.
 *
 * The probe makes one throwaway WebGL 2 (else WebGL 1) context on a detached canvas, once per page, and drops it for
 * the garbage collector. It must NOT force a loss (WEBGL_lose_context): Chromium (SwiftShader at least) then also
 * loses the next context the page makes, the real view's (Scene3D.browser.test.tsx proves the view keeps drawing).
 * An engine without the WebGL context types at all (jsdom) is "unavailable" without touching a canvas.
 */

export type WebGLSupport = 'available' | 'unavailable';

let cached: WebGLSupport | undefined;

function probe(): WebGLSupport {
  if (typeof document === 'undefined') return 'unavailable';
  if (typeof WebGL2RenderingContext === 'undefined' && typeof WebGLRenderingContext === 'undefined') {
    return 'unavailable';
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    return context === null ? 'unavailable' : 'available';
  } catch {
    return 'unavailable';
  }
}

/** The device's WebGL support (probed on the first call, then remembered for the page). */
export function webglSupport(): WebGLSupport {
  cached ??= probe();
  return cached;
}

/** Forgets the probe's answer (tests that stub WebGL away, then restore it). */
export function resetWebGLSupport(): void {
  cached = undefined;
}
