/**
 * The attach file (L.10): `engine.attach.json` in the app folder, written by the lock's holder once its engine
 * listens, so a second launcher on the same folder reaches that engine instead of booting another. It holds the
 * port and the launch token (LOCAL_TOKEN), so it is 0600 (POSIX; on Windows the app folder is the person's own
 * profile) and written whole (a temp file renamed over it): a reader never sees half of one.
 *
 * It names the lock's instance id too: a file left by a holder that died is never taken for its successor's.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, unlinkSync } from 'node:fs';
import { chmod, open, readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import * as z from 'zod';

export const ATTACH_FILE = 'engine.attach.json';
export const ATTACH_MODE = 0o600;

const attachSchema = z.object({
  v: z.literal(1),
  /** The loopback port the engine listens on. */
  port: z.number().int().min(1).max(65_535),
  /** LOCAL_TOKEN: every request carries it as `Authorization: Bearer`. */
  token: z.string().min(32),
  pid: z.number().int().positive(),
  /** The lock's instance id (./lock.ts): which holder wrote this file. */
  instance: z.string().min(8),
  version: z.string(),
  /** The server modules the engine runs (`sessions` once the agent loop is local, L.4). */
  modules: z.array(z.string()),
});
export type AttachInfo = z.infer<typeof attachSchema>;

/** `http://127.0.0.1:<port>`: the engine's base URL. */
export const attachUrl = (info: Pick<AttachInfo, 'port'>): string => `http://127.0.0.1:${String(info.port)}`;

/** Writes the file whole; `mode` is 0600 (only the proof's mutant passes another). */
export async function writeAttach(dir: string, info: AttachInfo, mode: number = ATTACH_MODE): Promise<void> {
  const file = join(dir, ATTACH_FILE);
  const temp = join(dir, `.${ATTACH_FILE}.${randomBytes(6).toString('hex')}.tmp`);
  const handle = await open(temp, 'wx', mode);
  try {
    // The create mode passes through the umask; set it outright as well.
    await handle.chmod(mode);
    await handle.writeFile(`${JSON.stringify(attachSchema.parse(info))}\n`, 'utf8');
  } finally {
    await handle.close();
  }
  try {
    await rename(temp, file);
    await chmod(file, mode);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

/** The attach file, or null when there is none or it does not parse. */
export async function readAttach(dir: string): Promise<AttachInfo | null> {
  let raw: string;
  try {
    raw = await readFile(join(dir, ATTACH_FILE), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  try {
    const parsed = attachSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Removes the attach file when it is still `instance`'s. */
export async function removeAttach(dir: string, instance: string): Promise<void> {
  const now = await readAttach(dir).catch(() => null);
  if (now?.instance === instance) await unlink(join(dir, ATTACH_FILE)).catch(() => undefined);
}

/** The same, for `process.on('exit')`, where nothing asynchronous runs. */
export function removeAttachSync(dir: string, instance: string): void {
  const file = join(dir, ATTACH_FILE);
  try {
    const parsed = attachSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
    if (parsed.success && parsed.data.instance === instance) unlinkSync(file);
  } catch {
    // Gone already.
  }
}
