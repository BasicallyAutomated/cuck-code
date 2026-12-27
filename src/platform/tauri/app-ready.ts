/**
 * Native smoke signal. After the first commit (src/app/startup.ts) it waits — bounded — for both worker
 * handshakes, then logs exactly ONE content-free line through tauri-plugin-log (Rust Stdout + LogDir):
 *
 *   app-ready build=<__BUILD_ID__> api=ready|failed markdown=ready|failed csp_violations=<n>[ engine=ready|failed]
 *
 * Smoke harnesses launch the SHIPPED artifact and wait ≤ 60 s for it (docker/lib/smoke-linux.sh in fresh
 * containers, docker/lib/smoke-launch.sh on macOS/Windows; both via docker/lib/app-ready.sh). One line proves
 * the bundle loaded under the production CSP, both module workers started on this webview, and the document
 * raised no CSP violation on the way — the count comes from theme-boot's early collector, which exists in
 * every build from the first byte of the document. It counts document-scope violations only: one raised
 * inside a worker fires on that worker's global scope and is not seen (a worker blocked from loading at all
 * shows up as `api=failed` / `markdown=failed` instead). The workers run under the same policy — the shell
 * sets it on their script responses (src-tauri/src/asset_csp.rs) — which tests/native/specs/csp.e2e.ts checks. The line is always written (a failed worker is
 * reported, never hidden), carries no user content, and nothing here ever throws into startup.
 *
 * A local-mode build (src/app/local-engine.ts) adds `engine=`: `ready` once the app's session check went through the
 * API worker to the app's own engine and came back with the one local person, `failed` otherwise. Builds without a
 * local engine leave the field out.
 */
import { info } from '@tauri-apps/plugin-log';
import type { AppServices } from '../../app/services.ts';

/**
 * Window property of theme-boot's CSP violation log. Must equal CSP_VIOLATION_LOG_KEY in
 * tools/vite-plugin-brand/theme-boot.ts (the writer; app code cannot import build tooling) — the unit
 * test reads that file to keep the two in step.
 */
export const CSP_VIOLATION_LOG_KEY = '__appCspViolations';

/** Handshakes take milliseconds; past this the line says `failed` rather than never appearing. */
export const HANDSHAKE_TIMEOUT_MS = 20_000;

export type ReadyState = 'ready' | 'failed';

export interface AppReadyReport {
  readonly build: string;
  readonly api: ReadyState;
  readonly markdown: ReadyState;
  /** `null` when the collector is missing: reported as `unknown`, which a smoke check treats as failure. */
  readonly cspViolations: number | null;
  /** Local-mode builds only: whether the UI reached its own engine (see above). */
  readonly engine?: ReadyState;
}

/** `ready` once `ready` resolves, `failed` if it rejects or `timeoutMs` passes first. Never rejects. */
export function settle(ready: Promise<unknown>, timeoutMs: number): Promise<ReadyState> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve('failed');
    }, timeoutMs);
    const finish = (state: ReadyState): void => {
      clearTimeout(timer);
      resolve(state);
    };
    ready.then(
      () => {
        finish('ready');
      },
      () => {
        finish('failed');
      },
    );
  });
}

/** Length of theme-boot's violation log on `target` (the window), or `null` if it is not there. */
export function countCspViolations(target: object): number | null {
  const log: unknown = Reflect.get(target, CSP_VIOLATION_LOG_KEY);
  return Array.isArray(log) ? log.length : null;
}

export function formatAppReadyLine(report: AppReadyReport): string {
  const csp = report.cspViolations === null ? 'unknown' : String(report.cspViolations);
  const engine = report.engine === undefined ? '' : ` engine=${report.engine}`;
  return `app-ready build=${report.build} api=${report.api} markdown=${report.markdown} csp_violations=${csp}${engine}`;
}

/**
 * Local-mode builds: one request through the API worker to the app's own engine (`getSession`, answered by the
 * engine's local identity). `undefined` when the build has no local engine.
 */
export async function engineState(services: AppServices, timeoutMs: number): Promise<ReadyState | undefined> {
  const state = services.localEngine;
  if (state === undefined || state === 'off') return undefined;
  if (state === 'unavailable') return 'failed';
  return settle(
    services.api.getSession().then((answer) => {
      if (answer === null) throw new Error('no session');
    }),
    timeoutMs,
  );
}

export async function reportAppReady(services: AppServices): Promise<void> {
  try {
    const [api, markdown] = await Promise.all([
      settle(services.apiHandle.ready, HANDSHAKE_TIMEOUT_MS),
      settle(services.markdown.ready, HANDSHAKE_TIMEOUT_MS),
    ]);
    const local = services.localEngine !== undefined && services.localEngine !== 'off';
    const engine = !local ? undefined : api === 'ready' ? await engineState(services, HANDSHAKE_TIMEOUT_MS) : 'failed';
    await info(
      formatAppReadyLine({
        build: __BUILD_ID__,
        api,
        markdown,
        cspViolations: countCspViolations(window),
        ...(engine === undefined ? {} : { engine }),
      }),
    );
  } catch {
    // The IPC bridge itself failed; a smoke harness then times out, which is the signal. Startup goes on.
    services.platform.log('error', 'app-ready.unreported');
  }
}
