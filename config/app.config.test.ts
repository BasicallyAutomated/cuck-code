import { afterEach, describe, expect, it, vi } from 'vitest';
import viteConfig from '../vite.config.ts';
import { API_MODE, API_MODE_ENV, resolveApiMode } from './app.config.ts';
import { CAPABILITIES } from './capabilities.ts';

describe('resolveApiMode', () => {
  it('production builds use the configured mode', () => {
    expect(resolveApiMode('http', { devSurfaces: false })).toBe('http');
    expect(resolveApiMode('mock', { devSurfaces: false })).toBe('mock');
  });

  it('dev surfaces (dev server, e2e build, Vitest) always use the mock', () => {
    expect(resolveApiMode('http', { devSurfaces: true })).toBe('mock');
  });

  it('a local-mode desktop build talks http to its own engine; dev surfaces and an override still win', () => {
    expect(resolveApiMode('mock', { devSurfaces: false, localEngine: true })).toBe('http');
    expect(resolveApiMode('mock', { devSurfaces: false, localEngine: false })).toBe('mock');
    expect(resolveApiMode('mock', { devSurfaces: true, localEngine: true })).toBe('mock');
    expect(resolveApiMode('mock', { devSurfaces: false, localEngine: true, override: 'mock' })).toBe('mock');
  });

  it('VITE_API_MODE overrides both; empty means unset; anything else fails the build', () => {
    expect(resolveApiMode('mock', { devSurfaces: false, override: 'http' })).toBe('http');
    expect(resolveApiMode('http', { devSurfaces: true, override: 'http' })).toBe('http');
    expect(resolveApiMode('http', { devSurfaces: false, override: 'mock' })).toBe('mock');
    expect(resolveApiMode('http', { devSurfaces: true, override: '' })).toBe('mock');
    expect(() => resolveApiMode('mock', { devSurfaces: false, override: 'HTTP' })).toThrow(API_MODE_ENV);
  });
});

describe('__API_MODE__ per build (vite.config.ts)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const defined = (command: 'build' | 'serve', mode: string): unknown => {
    const config = typeof viteConfig === 'function' ? viteConfig({ command, mode }) : viteConfig;
    if (config instanceof Promise) throw new Error('vite.config.ts is expected to be synchronous');
    return JSON.parse(String(config.define?.['__API_MODE__']));
  };

  it('e2e builds and the dev server run the mock; web builds run API_MODE, Tauri builds their own engine in local mode', () => {
    vi.stubEnv(API_MODE_ENV, '');
    expect(defined('build', 'e2e')).toBe('mock');
    expect(defined('serve', 'development')).toBe('mock');
    expect(defined('build', 'web')).toBe(API_MODE);
    const localEngine = CAPABILITIES.code.enabled && CAPABILITIES.code.localMode;
    expect(defined('build', 'tauri')).toBe(localEngine ? 'http' : API_MODE);
  });

  it('honours VITE_API_MODE', () => {
    vi.stubEnv(API_MODE_ENV, 'http');
    expect(defined('build', 'web')).toBe('http');
    expect(defined('build', 'e2e')).toBe('http');
  });
});
