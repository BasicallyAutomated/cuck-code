/**
 * One pass as a command (A4g.2): `node -e <boot> <chunk>…`, the driver, the script and the pass's input riding as
 * base64 argument chunks (a sandbox exec takes argv and nothing on stdin; each argument stays under the runner's
 * 64 KiB). And the other way: the pass's output, read from the one marked line of its stdout.
 */
import { BOOT_SOURCE, DRIVER_MARK, DRIVER_SOURCE } from './driver.ts';
import type { DriverInput, DriverOutput } from './types.ts';

/** Base64 characters per argument (the runner refuses an argument over 64 KiB). */
const CHUNK = 48 * 1024;
/**
 * Chunks per pass: the runner takes 256 arguments, but the kernel caps a command's whole argument list near 2 MiB,
 * so a pass stays under 1.5 MiB of arguments.
 */
const MAX_CHUNKS = 30;
export const MAX_SCRIPT_BYTES = 256 * 1024;
/** What one pass may carry in all (script, driver and journal): MAX_CHUNKS chunks of base64. */
export const MAX_PASS_BYTES = Math.floor((CHUNK * MAX_CHUNKS * 3) / 4);

export interface PassProgram {
  readonly argv: readonly string[];
  readonly bytes: number;
}

const encoder = new TextEncoder();

function base64(text: string): string {
  const bytes = encoder.encode(text);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/** The command for one pass, or why it cannot be built. */
export function passProgram(
  script: string,
  input: DriverInput,
  driver: string = DRIVER_SOURCE,
): PassProgram | { readonly tooLarge: 'script-too-large' | 'journal-too-large' } {
  if (encoder.encode(script).length > MAX_SCRIPT_BYTES) return { tooLarge: 'script-too-large' };
  const payload = JSON.stringify({ driver, script, input });
  const encoded = base64(payload);
  if (encoded.length > CHUNK * MAX_CHUNKS) return { tooLarge: 'journal-too-large' };
  const chunks: string[] = [];
  for (let index = 0; index < encoded.length; index += CHUNK) chunks.push(encoded.slice(index, index + CHUNK));
  return { argv: ['node', '-e', BOOT_SOURCE, ...chunks], bytes: payload.length };
}

/** The pass's output from its stdout, or a failure naming what came back instead. */
export function readPassOutput(stdout: string, stderr: string, exitCode: number): DriverOutput {
  const line = stdout
    .split('\n')
    .reverse()
    .find((candidate) => candidate.startsWith(DRIVER_MARK));
  if (line === undefined) {
    const tail = (stderr.trim() || stdout.trim()).slice(-2000);
    return {
      status: 'failed',
      error: `the workflow pass exited ${String(exitCode)} without an answer: ${tail}`,
      loops: [],
    };
  }
  try {
    return JSON.parse(line.slice(DRIVER_MARK.length)) as DriverOutput;
  } catch {
    return { status: 'failed', error: 'the workflow pass printed an unreadable answer', loops: [] };
  }
}
