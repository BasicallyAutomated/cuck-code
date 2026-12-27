/**
 * The mock's session under a page's states (accounts phase 3d): who is asking is the engine's answer to the caller,
 * never a page's loading, empty or error state, so a global state leaves the sample person (an admin) in place, and
 * the Machines tab with them. A state of the session itself is asked for by name, as before.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { MOCK_SESSION } from '../../../src/mocks/auth.mock.ts';
import { backend, ctx, data, disposeMockBackends, failure } from './mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

describe('the mock session', () => {
  it('stays the sample person under every global state', async () => {
    for (const mock of ['populated', 'empty', 'error', 'loading']) {
      await expect(backend({ mock }).getSession(ctx()), mock).resolves.toEqual(MOCK_SESSION);
    }
  });

  it('negative control: a global state still reaches the other endpoints', async () => {
    expect(await failure(backend({ mock: 'error' }).getSettings(ctx()))).toEqual(
      data.endpoints.getSettings.error.error,
    );
  });

  it('answers its own state when named: none, or a failure', async () => {
    await expect(backend({ mock: 'getSession:empty' }).getSession(ctx())).resolves.toBeNull();
    expect(await failure(backend({ mock: 'getSession:error' }).getSession(ctx()))).toEqual(
      data.endpoints.getSession.error.error,
    );
  });
});
