/**
 * Whether the browser's WebGL survives a draw call: one triangle on a throwaway canvas, then a pause. The EL9 host's
 * headless Chromium (SwiftShader) loses its context on the first draw of any program, so specs that need a drawn 3D
 * view skip there and say why; the Playwright image draws (docker/playwright/run.sh, which CI uses).
 */
import type { Page } from '@playwright/test';

export const CANNOT_DRAW =
  'this browser’s headless WebGL loses its context on a draw (the EL9 host); the Playwright image runs it';

export const NO_WEBGL =
  'this browser has no WebGL at all (Firefox in the Playwright image finds no GL driver: "Exhausted GL driver options"), so a 3D view shows its fallback and never loads the 3D chunk';

/** Whether the browser makes a WebGL context at all (the probe the 3D views run: WebGL 2, else WebGL 1). */
export function hasWebGL(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    return (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) !== null;
  });
}

export function canDrawWebGL(page: Page): Promise<boolean> {
  return page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (gl === null) return false;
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
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return !gl.isContextLost();
  });
}
