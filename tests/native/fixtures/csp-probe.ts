/**
 * The CSP probe worker: a dedicated worker the E2E build serves from the app's own origin, like the app's
 * workers, so a native spec can watch the policy a worker actually runs under (tests/native/specs/csp.e2e.ts).
 * The app's own workers cannot be asked to fetch an arbitrary URL — api.worker even drops `fetch` in mock
 * mode — so the probe stands in for "any script of the app running in a worker".
 *
 * It exists only in the E2E build: ./stage.ts writes it into that build's frontend
 * (src-tauri/tauri.e2e.conf.json runs it after `pnpm build:e2e`), and the release gate
 * (docker/lib/assert-no-webdriver.sh) fails a release frontend that contains it.
 */

/** Where the E2E build serves the probe (a path on the app's origin). */
export const CSP_PROBE_PATH = '/e2e-fixtures/csp-probe.worker.js';

/** Release-gate marker: present in the staged file, never in a release frontend. */
export const E2E_FIXTURE_MARKER = 'native-e2e-fixture';

/**
 * What the probe posts back for each `{ url }` it is sent: `fetched` (a response, opaque or not) or
 * `refused: <error name>`. No violation report: WebKitGTK raises no `securitypolicyviolation` in a worker's
 * scope (2.50), so the evidence that a policy refused a request is a server that never sees it.
 */
export type CspProbeOutcome = string;

/**
 * The worker's body. Serialized with Function.prototype.toString (see ./stage.ts), so it must be
 * self-contained: no imports, no closure over this module.
 */
export function cspProbeWorker(): void {
  addEventListener('message', (event) => {
    const { url } = (event as MessageEvent<{ readonly url: string }>).data;
    // no-cors: without a policy in the way, any reachable server counts as fetched (an opaque response).
    fetch(url, { mode: 'no-cors', cache: 'no-store' })
      .then(
        () => 'fetched',
        (error: unknown) => `refused: ${error instanceof Error ? error.name : String(error)}`,
      )
      .then((outcome) => {
        postMessage(outcome);
      })
      .catch(() => undefined);
  });
}
