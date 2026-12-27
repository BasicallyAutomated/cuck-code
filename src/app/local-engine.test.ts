import { describe, expect, it, vi } from 'vitest';
import { chooseLocalEngine, localEngineBuild } from './local-engine.ts';

const ON = { apiMode: 'http', code: { enabled: true, localMode: true } } as const;
const endpoint = { baseUrl: 'http://127.0.0.1:41234', token: 'f'.repeat(64) };
/** The engine's LAN page (A1.20) is not what these tests choose; never called. */
const lan = () => Promise.reject(new Error('lan-unused'));

describe('localEngineBuild', () => {
  it('is on only for an http build with the code workspace and local mode on', () => {
    expect(localEngineBuild(ON)).toBe(true);
    expect(localEngineBuild({ ...ON, apiMode: 'mock' })).toBe(false);
    expect(localEngineBuild({ ...ON, code: { enabled: true, localMode: false } })).toBe(false);
    expect(localEngineBuild({ ...ON, code: { enabled: false, localMode: true } })).toBe(false);
  });

  it('is off in the default build (mock backend, local mode off)', () => {
    expect(localEngineBuild()).toBe(false);
  });
});

describe('chooseLocalEngine', () => {
  it('connects to the endpoint the platform reports', async () => {
    const log = vi.fn();
    const choice = await chooseLocalEngine(
      { localEngine: { endpoint: () => Promise.resolve(endpoint), lan }, log },
      ON,
    );
    expect(choice).toEqual({ state: 'connected', endpoint });
    expect(log).not.toHaveBeenCalled();
  });

  it('is off when the host has no local engine (web, mobile) or the build has none', async () => {
    const ask = vi.fn(() => Promise.resolve(endpoint));
    expect(await chooseLocalEngine({ log: vi.fn() }, ON)).toEqual({ state: 'off' });
    expect(
      await chooseLocalEngine({ localEngine: { endpoint: ask, lan }, log: vi.fn() }, { ...ON, apiMode: 'mock' }),
    ).toEqual({ state: 'off' });
    expect(ask).not.toHaveBeenCalled();
  });

  it('logs the code and goes on when the engine cannot be reached', async () => {
    const log = vi.fn();
    const failing = { endpoint: () => Promise.reject(new Error('engine-missing')), lan };
    expect(await chooseLocalEngine({ localEngine: failing, log }, ON)).toEqual({ state: 'unavailable' });
    expect(log).toHaveBeenCalledWith('warn', 'engine.unavailable', { code: 'engine-missing' });
  });
});

describe('reaskLocalEngine', () => {
  it('answers the engine the platform reports now, and null when there is none or it cannot be reached', async () => {
    const { reaskLocalEngine } = await import('./local-engine.ts');
    const fresh = { baseUrl: 'http://127.0.0.1:42000', token: 'e'.repeat(64) };
    const log = vi.fn();
    expect(
      await reaskLocalEngine({ localEngine: { endpoint: () => Promise.resolve(fresh), lan }, log }, 'unauthorized'),
    ).toEqual(fresh);
    expect(await reaskLocalEngine({ log }, 'unreachable')).toBeNull();
    const failing = { endpoint: () => Promise.reject(new Error('engine-down')), lan };
    expect(await reaskLocalEngine({ localEngine: failing, log }, 'unreachable')).toBeNull();
    expect(log).toHaveBeenCalledWith('warn', 'engine.reask.failed', { code: 'engine-down' });
  });
});
