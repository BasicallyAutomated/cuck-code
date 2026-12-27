/**
 * The app's CSP and code apps (capability `apps.code`): `frame-src` names the user-content origin only while code apps
 * are on AND an origin is configured (APPS_ORIGIN); otherwise nothing may be framed. The test pins the switch both ways
 * (`withSwitches`) and reads the shipped configuration through `cspDirectives`.
 */
import { describe, expect, it, vi } from 'vitest';
import { APPS_ORIGIN } from '../../../config/app.config.ts';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { codeAppsFrameSrc, cspDirectives, cspHeaderValue } from '../../../config/csp.ts';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { apps: { code: false } }),
);

const ORIGIN = 'https://usercontent.example-apps.com';

describe('codeAppsFrameSrc', () => {
  it('frames the user-content origin only with code apps on and an origin set', () => {
    expect(codeAppsFrameSrc(true, ORIGIN)).toBe(ORIGIN);
    expect(codeAppsFrameSrc(true, null)).toBe("'none'");
    expect(codeAppsFrameSrc(false, ORIGIN)).toBe("'none'");
    expect(codeAppsFrameSrc(false, null)).toBe("'none'");
  });
});

describe('the CSP with code apps off', () => {
  it('frames nothing, on the web and in the desktop app', () => {
    expect(CAPABILITIES.apps.code).toBe(false);
    for (const target of ['web', 'tauri'] as const) {
      expect(cspDirectives(target)['frame-src']).toBe("'none'");
      expect(cspHeaderValue(target)).toContain("frame-src 'none'");
    }
  });

  it('with code apps on and a user-content origin, frames exactly that origin', async () => {
    vi.resetModules();
    vi.doMock('../../../config/capabilities.ts', async (importOriginal) =>
      (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { apps: { code: true } }),
    );
    vi.doMock('../../../config/app.config.ts', async (importOriginal) => ({
      ...(await importOriginal<typeof import('../../../config/app.config.ts')>()),
      APPS_ORIGIN: ORIGIN,
    }));
    const csp = await import('../../../config/csp.ts');
    expect(csp.cspDirectives('web')['frame-src']).toBe(ORIGIN);
    expect(csp.cspDirectives('tauri')['frame-src']).toBe(ORIGIN);
    expect(csp.cspDirectives('web')['script-src']).toBe("'self'");
    vi.doUnmock('../../../config/app.config.ts');
    vi.doUnmock('../../../config/capabilities.ts');
    vi.resetModules();
  });

  it('keeps every other directive whatever the switch (scripts stay self-only)', () => {
    const directives = cspDirectives('web');
    expect(directives['script-src']).toBe("'self'");
    expect(directives['connect-src']).not.toContain(APPS_ORIGIN ?? 'no-origin');
  });
});
