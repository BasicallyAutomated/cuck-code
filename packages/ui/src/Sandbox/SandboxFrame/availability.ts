/**
 * Where sandboxed code can run, and with what sandbox: shared by SandboxFrame and the callers that hide what could
 * never start (the plugin runtime).
 */

/**
 * The only sandbox token: scripts run, in an opaque origin. Never add `allow-same-origin` (the frame would share the
 * app's origin, storage and cookies), `allow-top-navigation*`, `allow-popups*`, `allow-forms` or `allow-modals`.
 */
export const SANDBOX_TOKENS = 'allow-scripts';

/**
 * Whether a `srcdoc` frame can run here. Its document inherits the embedding page's CSP, and every build serves the app
 * with `script-src 'self'`, which blocks the frame's inline scripts; only the dev server and the test runners serve no
 * CSP. Elsewhere sandboxed code needs the user-content origin (`runtimeUrl`).
 */
const SRCDOC_RUNS: boolean = import.meta.env.DEV;

/** Whether sandboxed code can run in this build with this runtime page. */
export function sandboxAvailable(runtimeUrl: string | null): boolean {
  return runtimeUrl !== null || SRCDOC_RUNS;
}
