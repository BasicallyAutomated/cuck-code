/**
 * A screenshot of this machine's own screen (protocol 1.3 `screen.capture`, A3.23; DESIGN § Long-horizon › Previews:
 * "for game tests, the agent watches a worker's screen"). The worker CLI decides whether its person allows it
 * (`denied` otherwise); this file only takes the picture, with what the OS already has:
 *
 *   Linux, Wayland  `grim -t png -`                      (the compositor's own capture)
 *   Linux, X11      `xwd -root -silent`, decoded here   (no image library needed: ./png.ts)
 *   macOS           `screencapture -x -t png <file>`
 *   Windows         PowerShell's System.Drawing CopyFromScreen of the primary screen
 *
 * No display (a headless Linux server: neither WAYLAND_DISPLAY nor DISPLAY) answers `no_display`; a capture program
 * that is not installed answers `unsupported`. The image is always PNG, scaled down (never up) to `maxEdge`.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ScreenRefusal } from '../protocol/worker-frames.ts';
import { decodeXwd, encodePng, fitWithin, pngSize } from './png.ts';

export type ScreenCapture =
  | {
      readonly ok: true;
      readonly mediaType: 'image/png';
      readonly width: number;
      readonly height: number;
      readonly bytes: number;
      readonly sha256: string;
      readonly capturedAt: number;
      readonly data: Uint8Array;
    }
  | { readonly ok: false; readonly reason: ScreenRefusal; readonly error: string };

export interface CaptureOptions {
  readonly display?: number;
  readonly maxEdge?: number;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly now?: () => number;
}

const MAX_BYTES = 48 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

class Missing extends Error {}

/** Runs a capture program and answers its stdout; `Missing` when it is not installed. */
function run(
  file: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, [...args], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size <= MAX_BYTES * 4) chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 1000) stderr += chunk.toString('utf8');
    });
    child.once('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT' ? new Missing(file) : error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`${file} exited ${String(code)}: ${stderr.trim().slice(0, 300)}`));
    });
  });
}

const WINDOWS_SCRIPT = (maxEdge: number) => `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$img = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($img)
$g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
$scale = [Math]::Min(1.0, ${String(maxEdge)} / [Math]::Max($b.Width, $b.Height))
if ($scale -lt 1.0) { $img = New-Object System.Drawing.Bitmap $img, ([int]($b.Width * $scale)), ([int]($b.Height * $scale)) }
$ms = New-Object System.IO.MemoryStream
$img.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
[Console]::Out.Write([Convert]::ToBase64String($ms.ToArray()))`;

async function pngOf(options: CaptureOptions): Promise<Uint8Array | ScreenCapture> {
  const platform = options.platform ?? process.platform;
  const env = options.env;
  if (platform === 'win32') {
    const script = WINDOWS_SCRIPT(options.maxEdge ?? 100_000);
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], env);
    return Buffer.from(Buffer.from(out).toString('ascii').trim(), 'base64');
  }
  if (platform === 'darwin') {
    const dir = await mkdtemp(path.join(tmpdir(), 'shot-'));
    try {
      const file = path.join(dir, 'screen.png');
      await run('screencapture', ['-x', '-t', 'png', '-D', String((options.display ?? 0) + 1), file], env);
      if (options.maxEdge !== undefined) await run('sips', ['-Z', String(options.maxEdge), file], env);
      return await readFile(file);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  if (env['WAYLAND_DISPLAY'] !== undefined && env['WAYLAND_DISPLAY'] !== '') {
    return run('grim', ['-t', 'png', '-'], env);
  }
  const display = env['DISPLAY'];
  if (display === undefined || display === '') {
    return { ok: false, reason: 'no_display', error: 'this machine has no display (no DISPLAY or WAYLAND_DISPLAY)' };
  }
  const dump = await run('xwd', ['-root', '-silent', '-display', display], env);
  return encodePng(fitWithin(decodeXwd(dump), options.maxEdge));
}

/** Takes the picture: the PNG and its size and hash, or why there is none. */
export async function captureScreen(options: CaptureOptions): Promise<ScreenCapture> {
  let png: Uint8Array | ScreenCapture;
  try {
    png = await pngOf(options);
  } catch (error) {
    if (error instanceof Missing)
      return { ok: false, reason: 'unsupported', error: `no screen capture program here (${error.message})` };
    return { ok: false, reason: 'unsupported', error: error instanceof Error ? error.message : String(error) };
  }
  if (!(png instanceof Uint8Array)) return png;
  const size = pngSize(png);
  if (size === null || png.byteLength > MAX_BYTES)
    return { ok: false, reason: 'unsupported', error: 'the capture was not a PNG this worker can send' };
  return {
    ok: true,
    mediaType: 'image/png',
    width: size.width,
    height: size.height,
    bytes: png.byteLength,
    sha256: createHash('sha256').update(png).digest('hex'),
    capturedAt: (options.now ?? Date.now)(),
    data: png,
  };
}
