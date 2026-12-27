/** Where the CLI finds the app folder (the desktop app's own) and the engine's server tree (L.10). */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { brand, envName } from '../src/brand.ts';
import { engineRootCandidates } from '../src/engine/open.ts';
import { appFolderPath } from '../src/engine/paths.ts';

const REPO = path.resolve(import.meta.dirname, '../../..');
const ID = brand.app.identifier;

describe('the app folder', () => {
  it('is the desktop app’s data folder on each platform, unless overridden', () => {
    expect(appFolderPath({}, 'linux', '/home/a')).toBe(path.join('/home/a/.local/share', ID));
    expect(appFolderPath({ XDG_DATA_HOME: '/data' }, 'linux', '/home/a')).toBe(path.join('/data', ID));
    expect(appFolderPath({ APPDATA: 'C:/Users/a/AppData/Roaming' }, 'win32', 'C:/Users/a')).toBe(
      path.join('C:/Users/a/AppData/Roaming', ID),
    );
    expect(appFolderPath({}, 'darwin', '/Users/a')).toBe(path.join('/Users/a/Library/Application Support', ID));
    expect(appFolderPath({ [envName('APP_DIR')]: '/tmp/x' }, 'linux', '/home/a')).toBe(path.resolve('/tmp/x'));
  });
});

describe('the engine tree', () => {
  it('is the repository’s server/ from the source tree and from a bundle built in it', () => {
    const server = path.join(REPO, 'server');
    expect(engineRootCandidates({}, path.join(REPO, 'packages/cli/src/engine'))[0]).toBe(server);
    expect(engineRootCandidates({}, path.join(REPO, 'packages/cli/dist'))).toContain(server);
    expect(engineRootCandidates({ [envName('ENGINE_ROOT')]: '/opt/engine' })).toEqual([path.resolve('/opt/engine')]);
  });
});
