/**
 * The mock's welcome inside AutoHUB (src/api/worker/mock/auth.ts, src/mocks/auth.mock.ts › HUB_WELCOMES): nothing to
 * welcome unless asked for by name (`?mock=getHubWelcome:empty`, never a page's global `empty`), and the engine's rules
 * for the choices: done once one succeeds; a new account the scenario refuses is the engine's 409 for a taken address,
 * so the welcome asked again says so and only linking works; a link names the sample person's account by its email
 * (any case), any other email is refused (403), and five refused lock linking (429).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { HUB_WELCOMES, MOCK_SESSION } from '../../../src/mocks/auth.mock.ts';
import { backend, ctx, disposeMockBackends, failure } from './mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

describe('the mock welcome inside AutoHUB', () => {
  it('is nothing to welcome by default and under a page’s empty state', async () => {
    await expect(backend().getHubWelcome(ctx())).resolves.toEqual({ required: false });
    await expect(backend({ mock: 'empty' }).getHubWelcome(ctx())).resolves.toEqual({ required: false });
  });

  it('is due only when asked for by name, and done once a new account is made', async () => {
    const api = backend({ mock: 'getHubWelcome:empty' });
    await expect(api.getHubWelcome(ctx())).resolves.toEqual(HUB_WELCOMES.newPerson);
    await expect(api.completeHubWelcome({ mode: 'create' }, ctx())).resolves.toEqual(MOCK_SESSION);
    await expect(api.getHubWelcome(ctx())).resolves.toEqual({ required: false });
  });

  it('a new account the scenario refuses leaves the address taken: asked again, only linking works', async () => {
    const api = backend({ mock: 'getHubWelcome:empty,completeHubWelcome:errorOnce' });
    expect((await failure(api.completeHubWelcome({ mode: 'create' }, ctx()))).code).toBe('conflict');
    await expect(api.getHubWelcome(ctx())).resolves.toEqual(HUB_WELCOMES.addressTaken);
    expect((await failure(api.completeHubWelcome({ mode: 'create' }, ctx()))).code).toBe('conflict');
    await expect(
      api.completeHubWelcome({ mode: 'link', email: ' Robin.Ashby@example.com ', password: 'any' }, ctx()),
    ).resolves.toEqual(MOCK_SESSION);
  });

  it('refuses a link to an email nobody has, and locks linking after five', async () => {
    const api = backend({ mock: 'getHubWelcome:empty' });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(
        (await failure(api.completeHubWelcome({ mode: 'link', email: 'x@example.com', password: 'p' }, ctx()))).code,
      ).toBe('forbidden');
    }
    const locked = await failure(
      api.completeHubWelcome({ mode: 'link', email: 'robin.ashby@example.com', password: 'p' }, ctx()),
    );
    expect(locked.code).toBe('rate_limited');
  });
});
