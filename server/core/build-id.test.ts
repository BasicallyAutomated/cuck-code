/**
 * D.7: this build's id comes from the file the image's build bakes in (server/BUILD_ID, ./config.ts › BUILD_ID_FILE),
 * never from an environment value that could hide or fake it. CUCK_BUILD_ID is read only when no file is there (a
 * test, a hand run); a different value beside the file refuses to start.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.ts';

const dir = mkdtempSync(join(tmpdir(), 'build-id-'));
const file = join(dir, 'BUILD_ID');
const base = { NODE_ENV: 'test', DATABASE_URL: 'sqlite::memory:' };

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('the build id', () => {
  it('is the baked file’s, which an empty or equal environment value does not change', () => {
    writeFileSync(file, 'cc-0123456789ab\n');
    expect(loadConfig(base, { buildIdFile: file }).CUCK_BUILD_ID).toBe('cc-0123456789ab');
    expect(loadConfig({ ...base, CUCK_BUILD_ID: '' }, { buildIdFile: file }).CUCK_BUILD_ID).toBe('cc-0123456789ab');
    expect(loadConfig({ ...base, CUCK_BUILD_ID: 'cc-0123456789ab' }, { buildIdFile: file }).CUCK_BUILD_ID).toBe(
      'cc-0123456789ab',
    );
  });

  it('refuses to start when the environment names another build, or the file is not a build id', () => {
    writeFileSync(file, 'cc-0123456789ab\n');
    expect(() => loadConfig({ ...base, CUCK_BUILD_ID: 'cc-ffffffffffff' }, { buildIdFile: file })).toThrow(ConfigError);
    writeFileSync(file, 'chat-0123\n');
    expect(() => loadConfig(base, { buildIdFile: file })).toThrow(ConfigError);
  });

  it('negative control: with no file, the environment value is the id (a test, a hand run)', () => {
    const missing = join(dir, 'none');
    expect(loadConfig({ ...base, CUCK_BUILD_ID: 'cc-ffffffffffff' }, { buildIdFile: missing }).CUCK_BUILD_ID).toBe(
      'cc-ffffffffffff',
    );
    expect(loadConfig(base, { buildIdFile: missing }).CUCK_BUILD_ID).toBeUndefined();
  });
});
