import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn<(command: string) => Promise<unknown>>();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: string) => invoke(command) }));

const { localEngineEndpoint } = await import('./local-engine.ts');

describe('localEngineEndpoint', () => {
  beforeEach(() => {
    invoke.mockReset();
  });

  it('turns the command answer into a loopback base URL and the token', async () => {
    invoke.mockResolvedValue({ port: 41234, token: 'abc' });
    await expect(localEngineEndpoint()).resolves.toEqual({ baseUrl: 'http://127.0.0.1:41234', token: 'abc' });
    expect(invoke).toHaveBeenCalledWith('local_engine');
  });

  it('hands over the window’s press key when the engine said one, and drops a malformed one', async () => {
    const press = 'd4'.repeat(32);
    invoke.mockResolvedValue({ port: 41234, token: 'abc', press });
    await expect(localEngineEndpoint()).resolves.toEqual({ baseUrl: 'http://127.0.0.1:41234', token: 'abc', press });
    invoke.mockResolvedValue({ port: 41234, token: 'abc', press: 'not-a-key' });
    await expect(localEngineEndpoint()).resolves.toEqual({ baseUrl: 'http://127.0.0.1:41234', token: 'abc' });
  });

  it('keeps the command code as the error message', async () => {
    invoke.mockRejectedValue('engine-missing');
    await expect(localEngineEndpoint()).rejects.toThrow('engine-missing');
  });

  it('answers engine-unavailable for anything it does not know, and for a malformed answer', async () => {
    invoke.mockRejectedValue('boom');
    await expect(localEngineEndpoint()).rejects.toThrow('engine-unavailable');
    invoke.mockResolvedValue({ port: '1', token: 2 });
    await expect(localEngineEndpoint()).rejects.toThrow('engine-unavailable');
  });
});
