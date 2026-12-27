/**
 * `<command> worker install <release> --trust <key>` and `<command> worker update <release>` (A3.4): the signed install and the
 * self-update, over ./update.ts. The FIRST install pins the release key the operator names (`--trust`, the key's
 * base64url public half) in `<config>/worker/release-keys.json` (0600); every later install or update verifies
 * against the pinned keys only, so a release can never bring its own key. A refused release changes nothing.
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { say } from '../copy.ts';
import { EXIT, type ExitCode } from '../exit.ts';
import { folderSource, installRelease, ReleaseRefused } from './update.ts';

const KEY = /^[A-Za-z0-9_-]{43}$/;

/** This machine's release platform (`linux-x64`, `win32-x64`, ...). */
export const releasePlatform = (): string => `${process.platform}-${process.arch}`;

async function pinnedKeys(file: string): Promise<readonly string[]> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((key): key is string => typeof key === 'string' && KEY.test(key)) : [];
  } catch {
    return [];
  }
}

export interface ReleaseCommand {
  readonly action: 'install' | 'update';
  readonly release: string;
  readonly trust: string | undefined;
  readonly configDir: string;
  readonly installDir: string;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

export async function releaseMain(command: ReleaseCommand): Promise<ExitCode> {
  const keysFile = path.join(command.configDir, 'worker', 'release-keys.json');
  let keys = await pinnedKeys(keysFile);
  if (command.action === 'install' && keys.length === 0) {
    if (command.trust === undefined || !KEY.test(command.trust)) {
      command.err(say('worker.trustNeeded'));
      return EXIT.usage;
    }
    keys = [command.trust];
  } else if (keys.length === 0) {
    command.err(say('worker.notInstalled'));
    return EXIT.failed;
  } else if (command.trust !== undefined && !keys.includes(command.trust)) {
    // A pinned machine never takes a new key from the command line: that is how a planted release would get in.
    command.err(say('worker.keyNotPinned'));
    return EXIT.auth;
  }
  try {
    const version = await installRelease(folderSource(path.resolve(command.release)), command.installDir, {
      trustedKeys: keys,
      platform: releasePlatform(),
    });
    const dir = path.dirname(keysFile);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(keysFile, `${JSON.stringify(keys)}\n`, { mode: 0o600 });
    await chmod(keysFile, 0o600);
    command.out(say('worker.installed', { version, dir: command.installDir }));
    return EXIT.ok;
  } catch (error) {
    if (!(error instanceof ReleaseRefused)) throw error;
    command.err(say('worker.releaseRefused', { reason: error.message }));
    return EXIT.auth;
  }
}
