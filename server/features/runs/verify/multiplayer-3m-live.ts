/**
 * multiplayer-3m's "watched live" (ledger A4.6; labelled assumption: the live topology view RECORDED during the run,
 * not a person watching): while the run goes, two records are made, both hermetic and headless.
 *
 *  - The EVENT LOG: what the topology view reads (`GET /v1/projects/:id/runs`, the list it polls every 2 s while a run
 *    is live), sampled every 500 ms; each sample that changed is one JSON line: the run's state, each role's state and
 *    address, and the events new since the last line.
 *  - SCREENSHOTS of the real view: the app's dev server in http mode against the run's own server, a headless
 *    Chromium (Playwright's, launched here, never a browser on anyone's desktop) signed in as the run's person, the
 *    project open, the Runs tab of its bottom panel shown; one shot every 2 s and one after the end.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import type { Run } from '../../../../src/api/contract/runs.ts';
import { paths } from '../../../../src/app/route-paths.ts';
import { en } from '../../../../src/copy/en/index.ts';
import type { RunsStack } from './fixture.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..');

/** The app's dev server against `api` (http mode), on `port`; resolves once it answers. */
export async function startWebApp(api: string, port: number): Promise<ChildProcess> {
  const web = spawn('pnpm', ['exec', 'vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: REPO_ROOT,
    env: { ...process.env, VITE_API_MODE: 'http', VITE_API_BASE_URL: api },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let log = '';
  web.stdout.on('data', (chunk: Buffer) => (log = (log + chunk.toString()).slice(-2000)));
  web.stderr.on('data', (chunk: Buffer) => (log = (log + chunk.toString()).slice(-2000)));
  for (let waited = 0; ; waited += 500) {
    if (web.exitCode !== null) throw new Error(`the dev server exited: ${log}`);
    if (waited > 180_000) throw new Error(`the dev server did not answer: ${log}`);
    const up = await fetch(`http://127.0.0.1:${String(port)}/`).then(
      (response) => response.ok,
      () => false,
    );
    if (up) return web;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Stops the dev server and everything it started (its process group). */
export function stopWebApp(web: ChildProcess): void {
  if (web.pid !== undefined && web.exitCode === null) {
    try {
      process.kill(-web.pid, 'SIGTERM');
    } catch {
      web.kill('SIGTERM');
    }
  }
}

export interface LiveView {
  readonly browser: Browser;
  readonly page: Page;
}

/** Opens the app as its one person and the project (the walk's own path, tests/e2e/code-walk/code.walk.ts). */
export async function openProject(web: string, projectName: string): Promise<LiveView> {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1400 } });
  // The dev server compiles the app on its first visit: slow under a loaded host, so the first wait is long.
  page.setDefaultTimeout(60_000);
  await page.goto(`${web}${paths.home()}`, { timeout: 180_000 });
  const nav = page.getByRole('navigation', { name: 'Primary' });
  const accept = page.getByRole('button', { name: en.ui.acceptTerms.accept });
  const gated = await accept
    .waitFor({ timeout: 15_000 })
    .then(() => true)
    .catch(() => false);
  if (gated) await accept.click();
  await nav.waitFor({ timeout: 30_000 });
  await nav.getByRole('link', { name: en.shell.routes.code }).click();
  await page.getByRole('button', { name: en.code.projects.open.replace('{name}', projectName) }).click();
  await page.locator('h1', { hasText: projectName }).waitFor({ timeout: 30_000 });
  return { browser, page };
}

/** Shows the Runs tab of the bottom panel (by keyboard: its resize handle sits over the tab row's top edge). */
export async function showRuns(view: LiveView): Promise<void> {
  const tabs = view.page.getByRole('tablist', { name: en.code.panel.label });
  const tab = tabs.getByRole('tab', { name: en.code.runs.tab });
  await tab.focus();
  await view.page.keyboard.press('Enter');
  await view.page.getByRole('region', { name: en.code.runs.region }).last().waitFor({ timeout: 30_000 });
  // Pull the panel up (its resize handle sits on the tab row's top edge), so the role cards show in the shots.
  const box = await tabs.boundingBox();
  if (box !== null) {
    await view.page.mouse.move(box.x + box.width / 2, box.y - 2);
    await view.page.mouse.down();
    await view.page.mouse.move(box.x + box.width / 2, 160, { steps: 8 });
    await view.page.mouse.up();
  }
}

/**
 * The view reads the list again only while a run it knows is live, and holds it fresh for 60 s, so a run started
 * after the last one ended is not seen until the list is stale AND read again (an Intake finding). The app does not
 * refetch on window focus (src/app/services.ts), so the workspace is mounted again: a stale query is read on mount.
 */
export async function refreshRuns(view: LiveView, projectName: string): Promise<void> {
  // The workspace mounted again (away to Chat, back to Code, then the project): a fresh read on mount.
  const nav = view.page.getByRole('navigation', { name: 'Primary' });
  await nav.getByRole('link', { name: en.shell.routes.chat }).click();
  await view.page.locator('h1', { hasText: projectName }).waitFor({ state: 'detached', timeout: 30_000 });
  await nav.getByRole('link', { name: en.shell.routes.code }).click();
  const open = view.page.getByRole('button', { name: en.code.projects.open.replace('{name}', projectName) });
  await open.waitFor({ timeout: 10_000 }).catch(() => undefined);
  if (await open.isVisible().catch(() => false)) await open.click();
  await view.page.locator('h1', { hasText: projectName }).waitFor({ timeout: 30_000 });
  await showRuns(view);
}

interface Sample {
  readonly at: string;
  readonly state: string;
  readonly roles: readonly { readonly name: string; readonly state: string; readonly address: string | null }[];
  readonly events: readonly {
    readonly at: string;
    readonly role: string | null;
    readonly kind: string;
    readonly text: string;
  }[];
}

/**
 * Records the run live until it ended: the event log (`events.jsonl`) and the screenshots (`shots/`), into `dir`.
 * Answers how many samples and shots it took, and the run as it ended.
 */
export async function recordLive(
  stack: RunsStack,
  runId: string,
  view: LiveView | null,
  dir: string,
  onSample?: (run: Run) => Promise<void>,
): Promise<{ readonly samples: number; readonly shots: readonly string[]; readonly run: Run }> {
  mkdirSync(path.join(dir, 'shots'), { recursive: true });
  const log = path.join(dir, 'events.jsonl');
  let lastKey = '';
  let seenEvents = 0;
  let samples = 0;
  const shots: string[] = [];
  let lastShot = 0;
  const shoot = async (state: string): Promise<void> => {
    if (view === null) return;
    const file = path.join(dir, 'shots', `${String(shots.length).padStart(3, '0')}-${state}.png`);
    await view.page.screenshot({ path: file, fullPage: false }).then(
      () => shots.push(file),
      () => undefined,
    );
  };
  for (;;) {
    const list = (await stack.api('GET', `/v1/projects/${stack.stack.project.id}/runs`)).body as {
      runs: readonly Run[];
    };
    const run = list.runs.find((candidate) => candidate.id === runId);
    if (run === undefined) throw new Error(`the view's list has no run ${runId}`);
    const sample: Sample = {
      at: new Date().toISOString(),
      state: run.state,
      roles: run.roles.map((role) => ({ name: role.name, state: role.state, address: role.address })),
      events: run.events.slice(seenEvents).map(({ at, role, kind, text }) => ({ at, role, kind, text })),
    };
    seenEvents = run.events.length;
    const key = JSON.stringify([sample.state, sample.roles]);
    if (key !== lastKey || sample.events.length > 0) {
      appendFileSync(log, `${JSON.stringify(sample)}\n`);
      samples += 1;
      lastKey = key;
    }
    await onSample?.(run);
    const ended = !['starting', 'running', 'collecting'].includes(run.state);
    if (ended || Date.now() - lastShot >= 2_000) {
      lastShot = Date.now();
      await shoot(run.state);
    }
    if (ended) {
      // One more after the view's next read, so the last shot shows the end.
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      await shoot(`${run.state}-final`);
      return { samples, shots, run };
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
