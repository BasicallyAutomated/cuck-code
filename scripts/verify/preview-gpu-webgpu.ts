/**
 * verify-preview-gpu-webgpu (ledger A2c.3, the WebGPU half): does a published page at the OPAQUE origin get WebGPU on
 * the rig's real GPU, or only a software adapter? verify-previews-gpu (./previews-gpu.ts) proves WebGL2 on the card and
 * only REPORTS WebGPU; on the build host's RTX 5090 every flag set it tried gave headless Chromium's Dawn a software adapter
 * (google / swiftshader). This probe tries the flag sets that decide Dawn's adapter on Linux, one browser each, on
 * The CI VM's RTX 3080:
 *
 *   rq run --class linux-gpu --rig <ci-vm> --tier T1 --mem 6 --name <lane> \
 *     -- bash -c 'xvfb-run -a -s "-screen 0 1280x800x24" node scripts/verify/preview-gpu-webgpu.ts'
 *
 * The page is served with the SHIPPED header set (server/features/previews/headers.ts: CSP `sandbox` without
 * `allow-same-origin`) and, for every set, records: whether the document is opaque, the adapter (vendor, architecture,
 * device, description, fallback flag), whether a device was created and a frame drawn, and the screenshot's colours.
 *
 * The verdict is printed either way: HARDWARE (the first set whose adapter is the GPU AND drew a frame) or SOFTWARE
 * with each set's reason. Checks that fail the run: the page is not opaque; the negative control (Dawn forced to
 * SwiftShader) is not flagged software; the mutant (a classifier that flags nothing) is not caught. With
 * `--require-hardware` a SOFTWARE verdict fails it too.
 *
 * Measured 2026-11-16 (playwright 1.63, chromium-1243): HARDWARE on both cards. The CI VM's RTX 3080 Laptop:
 * adapter nvidia / ampere, not the fallback, a WebGPU frame drawn (6961 colours,
 * 41 % drawn) at origin "null". The build host's RTX 5090: nvidia / blackwell, the same frame.
 * What decides it is the BROWSER BUILD, not the flags: the full browser's new headless (`channel: 'chromium'`) answers
 * `requestAdapter()` with null under every flag set; Playwright's headless shell with native Vulkan
 * (`--use-vulkan=native --disable-vulkan-surface`) and the full browser HEADED under Xvfb both get the card. That is
 * why the earlier re-check (verify-previews-gpu, new headless) saw only SwiftShader.
 */
import { pathToFileURL } from 'node:url';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser } from 'playwright';
import { safetyHeaders } from '../../server/features/previews/headers.ts';
import { classifyRenderer, pngStats, type PngStats } from '../../server/features/previews/png-stats.ts';

interface Adapter {
  readonly vendor: string;
  readonly architecture: string;
  readonly device: string;
  readonly description: string;
  readonly fallback: boolean;
}

interface Probe {
  readonly origin: string;
  readonly gpu: boolean;
  readonly adapter: Adapter | null;
  readonly device: boolean;
  readonly drawn: boolean;
  readonly error: string;
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>webgpu probe</title></head>
<body style="margin:0;background:#111"><canvas id="c" width="480" height="320" style="display:block"></canvas>
<script>
window.__probe = (async () => {
  const out = { origin: String(window.origin), gpu: !!navigator.gpu, adapter: null, device: false, drawn: false, error: '' };
  if (!navigator.gpu) { out.error = 'navigator.gpu is absent'; return out; }
  try {
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) { out.error = 'requestAdapter() answered null'; return out; }
    const info = adapter.info || {};
    out.adapter = { vendor: String(info.vendor || ''), architecture: String(info.architecture || ''),
      device: String(info.device || ''), description: String(info.description || ''),
      fallback: Boolean(info.isFallbackAdapter ?? adapter.isFallbackAdapter ?? false) };
    const device = await adapter.requestDevice();
    out.device = true;
    const context = document.getElementById('c').getContext('webgpu');
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device, format, alphaMode: 'opaque' });
    const module = device.createShaderModule({ code: \`
      struct O { @builtin(position) p: vec4f, @location(0) uv: vec2f };
      @vertex fn vs(@builtin(vertex_index) i: u32) -> O {
        var ps = array<vec2f, 3>(vec2f(-0.9, -0.9), vec2f(0.9, -0.9), vec2f(0.0, 0.9));
        var o: O; o.p = vec4f(ps[i], 0.0, 1.0); o.uv = ps[i] * 0.5 + 0.5; return o;
      }
      @fragment fn fs(o: O) -> @location(0) vec4f {
        return vec4f(o.uv.x, o.uv.y, fract(o.uv.x * 9.0 + o.uv.y * 7.0), 1.0);
      }\` });
    const pipeline = device.createRenderPipeline({ layout: 'auto',
      vertex: { module, entryPoint: 'vs' }, fragment: { module, entryPoint: 'fs', targets: [{ format }] },
      primitive: { topology: 'triangle-list' } });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(),
      clearValue: { r: 0.05, g: 0.05, b: 0.1, a: 1 }, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(pipeline); pass.draw(3); pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    out.drawn = true;
  } catch (e) { out.error = (e && e.name ? e.name + ': ' : '') + String(e && e.message || e); }
  return out;
})();
</script></body></html>`;

/** One way to launch Chromium. */
interface FlagSet {
  readonly name: string;
  readonly headless: boolean;
  /** `chromium` (the full browser's new headless) or undefined (Playwright's headless shell). */
  readonly channel: 'chromium' | undefined;
  readonly args: readonly string[];
}

const WEBGPU = ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--no-sandbox'];
const VULKAN = ['--use-angle=vulkan', '--enable-features=Vulkan,WebGPU,VulkanFromANGLE,DefaultANGLEVulkan'];
const NATIVE = ['--use-vulkan=native', '--disable-vulkan-surface', '--disable-vulkan-fallback-to-gl-for-testing'];
const DAWN = [
  '--use-webgpu-adapter=default',
  '--use-webgpu-power-preference=default-high-performance',
  '--enable-dawn-features=allow_unsafe_apis',
  '--disable-gpu-sandbox',
];

export const FLAG_SETS: readonly FlagSet[] = [
  { name: 'new-headless+vulkan', headless: true, channel: 'chromium', args: [...WEBGPU, ...VULKAN] },
  { name: 'new-headless+vulkan-native', headless: true, channel: 'chromium', args: [...WEBGPU, ...VULKAN, ...NATIVE] },
  {
    name: 'new-headless+vulkan-native+dawn',
    headless: true,
    channel: 'chromium',
    args: [...WEBGPU, ...VULKAN, ...NATIVE, ...DAWN],
  },
  { name: 'headless-shell+vulkan-native', headless: true, channel: undefined, args: [...WEBGPU, ...VULKAN, ...NATIVE] },
  { name: 'headed-xvfb+vulkan', headless: false, channel: 'chromium', args: [...WEBGPU, ...VULKAN] },
  {
    name: 'headed-xvfb+vulkan-native+dawn',
    headless: false,
    channel: 'chromium',
    args: [...WEBGPU, ...VULKAN, ...NATIVE, ...DAWN],
  },
];

/** The negative control: Dawn forced onto SwiftShader must be flagged software by the same classifier. */
const SOFTWARE_SET: FlagSet = {
  name: 'software-control',
  headless: true,
  channel: 'chromium',
  args: [...WEBGPU, '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'],
};

export type Kind = 'hardware' | 'software' | 'none';

/** Hardware only when an adapter is offered, is not the fallback adapter and names no CPU rasteriser. */
export function classifyAdapter(adapter: Adapter | null): Kind {
  if (adapter === null) return 'none';
  if (adapter.fallback) return 'software';
  const text = [adapter.vendor, adapter.architecture, adapter.device, adapter.description].join(' ');
  if (/^google\b/i.test(adapter.vendor.trim()) && /swiftshader|^$/i.test(adapter.architecture.trim()))
    return 'software';
  return classifyRenderer(text);
}

interface Result {
  readonly set: FlagSet;
  readonly probe: Probe | null;
  readonly shot: PngStats | null;
  readonly kind: Kind;
  readonly launchError: string;
}

async function serve(): Promise<{ server: Server; url: string }> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { ...safetyHeaders(), 'content-type': 'text/html; charset=utf-8' });
    response.end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/` };
}

async function attempt(url: string, set: FlagSet): Promise<Result> {
  let browser: Browser | null = null;
  try {
    browser = await chromium.launch({
      headless: set.headless,
      ...(set.channel === undefined ? {} : { channel: set.channel }),
      args: [...set.args],
      timeout: 60_000,
    });
    const page = await (await browser.newContext({ viewport: { width: 480, height: 320 } })).newPage();
    await page.goto(url);
    const probe = await page.evaluate<Probe>('window.__probe');
    const shot = pngStats(await page.screenshot({ type: 'png' }));
    return { set, probe, shot, kind: classifyAdapter(probe.adapter), launchError: '' };
  } catch (error) {
    const text = error instanceof Error ? (error.message.split('\n')[0] ?? '') : String(error);
    return { set, probe: null, shot: null, kind: 'none', launchError: text.slice(0, 200) };
  } finally {
    await browser?.close().catch(() => undefined);
  }
}

function describe(result: Result): string {
  if (result.probe === null) return `${result.set.name}: did not launch (${result.launchError})`;
  const { probe, shot } = result;
  const adapter =
    probe.adapter === null
      ? 'no adapter'
      : `adapter vendor="${probe.adapter.vendor}" arch="${probe.adapter.architecture}" device="${probe.adapter.device}" ` +
        `description="${probe.adapter.description}" fallback=${String(probe.adapter.fallback)}`;
  return (
    `${result.set.name}: origin=${probe.origin} navigator.gpu=${String(probe.gpu)} ${adapter} (${result.kind}) ` +
    `device=${String(probe.device)} drawn=${String(probe.drawn)}` +
    (shot === null ? '' : ` screenshot colours=${String(shot.distinctColors)} drawn=${shot.drawnShare.toFixed(2)}`) +
    (probe.error === '' ? '' : ` error="${probe.error}"`)
  );
}

function drewOnCard(result: Result): boolean {
  return (
    result.kind === 'hardware' &&
    result.probe?.drawn === true &&
    result.shot !== null &&
    result.shot.distinctColors >= 64 &&
    result.shot.drawnShare >= 0.2
  );
}

async function main(): Promise<void> {
  const requireHardware = process.argv.includes('--require-hardware');
  const sets = FLAG_SETS.filter((set) => set.headless || (process.env['DISPLAY'] ?? '') !== '');
  const gpuName = process.env['RQ_GPU_NAME'] ?? 'the rig’s GPU';
  const say = (line: string): void => {
    process.stdout.write(`${line}\n`);
  };
  const problems: string[] = [];
  const { server, url } = await serve();
  try {
    say(
      `rig: ${process.env['RQ_RIG'] ?? 'unknown'} run ${process.env['RQ_RUN_ID'] ?? '-'} gpu ${gpuName}; ` +
        `chromium ${chromium.executablePath()}; display ${process.env['DISPLAY'] ?? '(none: headed sets skipped)'}`,
    );
    const results: Result[] = [];
    for (const set of sets) {
      const result = await attempt(url, set);
      results.push(result);
      say(describe(result));
    }
    const control = await attempt(url, SOFTWARE_SET);
    say(describe(control));
    for (const result of [...results, control]) {
      if (result.probe !== null && result.probe.origin !== 'null')
        problems.push(`${result.set.name}: the document is not opaque (window.origin ${result.probe.origin})`);
    }
    if ((control.probe?.adapter ?? null) === null)
      problems.push('NEGATIVE CONTROL gave no adapter: SwiftShader WebGPU could not be checked');
    else if (control.kind !== 'software')
      problems.push(`NEGATIVE CONTROL FAILED: the SwiftShader adapter was classified ${control.kind}`);
    const blind = (_adapter: Adapter | null): Kind => 'hardware';
    const mutantCaught = control.probe?.adapter !== undefined && blind(control.probe.adapter) !== control.kind;
    say(`negative control: SwiftShader flagged ${control.kind}; blind classifier caught=${String(mutantCaught)}`);
    if (!mutantCaught) problems.push('the mutant (a classifier that flags nothing) was not caught');
    const winner = results.find(drewOnCard);
    if (winner !== undefined) {
      const named = [winner.probe?.adapter?.vendor ?? '', winner.probe?.adapter?.architecture ?? '']
        .filter((part) => part !== '')
        .join(' / ');
      say(
        `VERDICT HARDWARE: WebGPU on ${named === '' ? gpuName : named} ` +
          `at the opaque origin with ${winner.set.name} (${winner.set.args.join(' ')})`,
      );
    } else {
      const reasons = results.map(
        (result) =>
          `${result.set.name}: ${
            result.probe === null
              ? `no launch (${result.launchError})`
              : result.probe.adapter === null
                ? result.probe.error || 'no adapter'
                : result.kind !== 'hardware'
                  ? `${result.kind} adapter (${result.probe.adapter.vendor} / ${result.probe.adapter.architecture})`
                  : `hardware adapter but no frame (${result.probe.error || 'blank screenshot'})`
          }`,
      );
      say(`VERDICT SOFTWARE: no flag set gave a WebGPU adapter on ${gpuName} that drew; ${reasons.join('; ')}`);
      if (requireHardware) problems.push('--require-hardware: WebGPU stayed off the GPU');
    }
  } finally {
    server.close();
  }
  if (problems.length > 0) {
    for (const problem of problems) say(`FAIL ${problem}`);
    process.exitCode = 1;
  } else say('verify-preview-gpu-webgpu: ok (opaque origin on every set, SwiftShader flagged, mutant caught)');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error: unknown) => {
    process.stderr.write(
      `verify-preview-gpu-webgpu: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
