/** The environment a local engine gets from its app folder (`localEngineEnv`): everything it writes stays in the folder. */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localEngineEnv } from './boot.ts';

describe('localEngineEnv', () => {
  it('puts uploads in the folder, not under the working directory (shakeout item 3: EACCES mkdir /app/data)', () => {
    const env = localEngineEnv('/data', {}, 't');
    expect(env['STORAGE_LOCAL_DIR']).toBe(join('/data', 'storage'));
    expect(env['PROJECTS_ROOT']).toBe(join('/data', 'projects'));
    expect(env['DATABASE_URL']).toBe(`sqlite:${join('/data', 'cuck.db')}`);
  });

  it('keeps a folder the person set', () => {
    expect(localEngineEnv('/data', { STORAGE_LOCAL_DIR: '/mnt/big' }, 't')['STORAGE_LOCAL_DIR']).toBe('/mnt/big');
    expect(localEngineEnv('/data', { STORAGE_LOCAL_DIR: '' }, 't')['STORAGE_LOCAL_DIR']).toBe(join('/data', 'storage'));
  });
});
