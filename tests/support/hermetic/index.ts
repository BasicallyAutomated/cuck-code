/**
 * The fakes a test uses so it passes a hermetic run (A3.29; docs/architecture/hermetic-runs.md): a browser opener that
 * records instead of opening, a temporary home, and a declared-host stub on loopback.
 */
export { fakeBrowser, type FakeBrowser } from './browser.ts';
export { tempHome, type TempHome } from './home.ts';
export { declaredHost, type DeclaredHost, type StubHandler } from './host.ts';
