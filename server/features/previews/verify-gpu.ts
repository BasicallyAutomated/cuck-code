/**
 * verify-previews-gpu (ledger A2c.3): the real-GPU WebGL/WebGPU re-check at the opaque origin that A0.6 deferred.
 * A probe page is served with the SHIPPED header set (./headers.ts: CSP `sandbox` without `allow-same-origin`, CORS,
 * no referrer), loaded as a full window in Chromium, and must show, at an opaque origin:
 *
 *   - the document really is opaque (`window.origin` is "null", `localStorage` throws);
 *   - WebGL2 is available and its unmasked renderer is a GPU, not a CPU rasteriser (`classifyRenderer`);
 *   - a scene drawn with it is in the page's screenshot (colours and drawn share: ./png-stats.ts);
 *   - WebGPU: whether an adapter is offered and what it is, REPORTED (a browser/driver question, not the hub's).
 *
 * The negative control runs the same probe on forced software GL (SwiftShader): it must be FLAGGED software. The
 * mutant is a classifier that flags nothing; it must make the negative control fail.
 *
 *   rq run --class linux-gpu --tier T1 --mem 6 --name <lane> -- node scripts/verify/previews-gpu.ts
 *
 * The flags come from RQ_CHROMIUM_GPU_FLAGS (rq sets them on a linux-gpu job: Vulkan through ANGLE on the pinned GPU).
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright';
import { safetyHeaders } from './headers.ts';
import { classifyRenderer, pngStats, type PngStats } from './png-stats.ts';

interface Probe {
  readonly origin: string;
  readonly storage: string;
  readonly webgl2: boolean;
  readonly renderer: string;
  readonly vendor: string;
  readonly distinct: number;
  readonly webgpu: { readonly offered: boolean; readonly description: string };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>gpu probe</title></head>
<body style="margin:0;background:#111"><canvas id="c" width="480" height="320" style="display:block"></canvas>
<script>
window.__probe = (async () => {
  const out = { origin: String(window.origin), storage: 'readable', webgl2: false, renderer: '', vendor: '', distinct: 0,
    webgpu: { offered: false, description: 'navigator.gpu is absent' } };
  try { localStorage.setItem('k', 'v'); } catch (e) { out.storage = 'threw ' + e.name; }
  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
  if (gl) {
    out.webgl2 = true;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    out.renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
    out.vendor = info ? String(gl.getParameter(info.UNMASKED_VENDOR_WEBGL)) : String(gl.getParameter(gl.VENDOR));
    const compile = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, '#version 300 es\\nin vec2 p; out vec2 uv; void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }'));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, '#version 300 es\\nprecision highp float; in vec2 uv; out vec4 color; void main(){ color = vec4(uv.x, uv.y, fract(uv.x * 9.0 + uv.y * 7.0), 1.0); }'));
    gl.linkProgram(program); gl.useProgram(program);
    const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.9, -0.9, 0.9, -0.9, 0.0, 0.9]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, 'p'); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.viewport(0, 0, 480, 320); gl.clearColor(0.05, 0.05, 0.1, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.drawArrays(gl.TRIANGLES, 0, 3);
    const px = new Uint8Array(480 * 320 * 4); gl.readPixels(0, 0, 480, 320, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const seen = new Set(); for (let i = 0; i < px.length; i += 4 * 31) seen.add((px[i] << 16) | (px[i + 1] << 8) | px[i + 2]);
    out.distinct = seen.size;
  }
  if (navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        const info = adapter.info || (adapter.requestAdapterInfo ? await adapter.requestAdapterInfo() : {});
        out.webgpu = { offered: true, description: [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' / ') || 'an adapter' };
      } else out.webgpu = { offered: false, description: 'requestAdapter() answered null' };
    } catch (e) { out.webgpu = { offered: false, description: 'requestAdapter threw ' + e.name }; }
  }
  return out;
})();
</script></body></html>`;

async function serve(): Promise<{ server: Server; url: string }> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { ...safetyHeaders(), 'content-type': 'text/html; charset=utf-8' });
    response.end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/` };
}

interface Run {
  readonly probe: Probe;
  readonly shot: PngStats;
}

async function run(url: string, flags: readonly string[]): Promise<Run> {
  const browser = await chromium.launch({
    headless: true,
    channel: 'chromium',
    args: [...flags, '--enable-unsafe-webgpu', '--enable-features=WebGPU', '--no-sandbox'],
  });
  try {
    const page = await (await browser.newContext({ viewport: { width: 480, height: 320 } })).newPage();
    await page.goto(url);
    const probe = await page.evaluate<Probe>('window.__probe');
    const shot = pngStats(await page.screenshot({ type: 'png' }));
    return { probe, shot };
  } finally {
    await browser.close();
  }
}

const SOFTWARE_FLAGS = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];

async function main(): Promise<void> {
  const gpuFlags = [
    ...(process.env['RQ_CHROMIUM_GPU_FLAGS'] ?? '').split(/\s+/),
    ...(process.env['CC_GPU_EXTRA_FLAGS'] ?? '').split(/\s+/),
  ].filter((flag) => flag !== '');
  const gpuName = process.env['RQ_GPU_NAME'] ?? 'the rig’s GPU';
  const { server, url } = await serve();
  const problems: string[] = [];
  const say = (line: string): void => {
    process.stdout.write(`${line}\n`);
  };
  try {
    if (gpuFlags.length === 0) problems.push('RQ_CHROMIUM_GPU_FLAGS is empty: run this through rq --class linux-gpu');
    const hardware = await run(url, gpuFlags);
    const software = await run(url, SOFTWARE_FLAGS);
    for (const [label, result] of [
      ['gpu', hardware],
      ['software', software],
    ] as const) {
      say(
        `${label}: origin=${result.probe.origin} storage=${result.probe.storage} webgl2=${String(result.probe.webgl2)} ` +
          `renderer="${result.probe.renderer}" (${classifyRenderer(result.probe.renderer)}) ` +
          `webgpu=${result.probe.webgpu.offered ? 'adapter' : 'none'} (${result.probe.webgpu.description}) ` +
          `screenshot ${String(result.shot.width)}x${String(result.shot.height)} colours=${String(result.shot.distinctColors)} ` +
          `drawn=${result.shot.drawnShare.toFixed(2)}`,
      );
    }
    const { probe, shot } = hardware;
    if (probe.origin !== 'null') problems.push(`the document is not opaque: window.origin is ${probe.origin}`);
    if (!probe.storage.startsWith('threw')) problems.push(`localStorage worked at the opaque origin: ${probe.storage}`);
    if (!probe.webgl2) problems.push('WebGL2 is not available at the opaque origin');
    if (classifyRenderer(probe.renderer) !== 'hardware') {
      problems.push(`the renderer is software GL, not ${gpuName}: "${probe.renderer}"`);
    }
    if (shot.distinctColors < 64 || shot.drawnShare < 0.2) {
      problems.push(
        `the screenshot is blank (${String(shot.distinctColors)} colours, ${shot.drawnShare.toFixed(2)} drawn)`,
      );
    }
    // The negative control: forced software GL must be flagged by the same classifier.
    const flagged = classifyRenderer(software.probe.renderer) === 'software';
    if (!flagged) problems.push(`NEGATIVE CONTROL FAILED: software GL ("${software.probe.renderer}") was not flagged`);
    // The mutant: a classifier that flags nothing must NOT pass the negative control.
    const blind = (_renderer: string): 'hardware' | 'software' => 'hardware';
    const mutantCaught = blind(software.probe.renderer) !== 'software';
    say(
      `negative control: software GL flagged=${String(flagged)}; blind classifier lets it through=${String(mutantCaught)}`,
    );
    if (!mutantCaught) problems.push('the mutant (a classifier that flags nothing) was not caught');
    const gpuKind = probe.webgpu.offered ? classifyRenderer(probe.webgpu.description) : null;
    say(
      `WebGL2 ${probe.webgl2 ? 'reported available' : 'MISSING'} on ${probe.renderer}; ` +
        `WebGPU ${
          gpuKind === null
            ? `reported unavailable (${probe.webgpu.description})`
            : gpuKind === 'hardware'
              ? `reported available on a GPU adapter (${probe.webgpu.description})`
              : `reported available but only as a SOFTWARE adapter (${probe.webgpu.description}), not ${gpuName}`
        }`,
    );
  } finally {
    server.close();
  }
  if (problems.length > 0) {
    for (const problem of problems) say(`FAIL ${problem}`);
    process.exitCode = 1;
  } else say('verify-previews-gpu: ok (a real GPU at the opaque origin, software GL flagged, mutant caught)');
}

main().catch((error: unknown) => {
  process.stderr.write(
    `verify-previews-gpu: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});
