/**
 * The stage scripts/verify/hermetic-runs.ts runs on (A3.29): a stand-in desktop (a "real" xdg-open and BROWSER that
 * leave a marker when anything reaches them, DISPLAY, an SSH agent, a token), a stand-in real home, and a project
 * with the planted tests (./planted.ts). Nothing here touches the machine's own home or desktop.
 */
import { chmod, mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  citizenNodeTest,
  offenderNodeTest,
  offenderVitest,
  NET_PROBE,
  outsiderNodeTest,
  SECRET,
  type PlantedPaths,
} from './planted.ts';

export interface Stage {
  readonly root: string;
  readonly realHome: string;
  readonly project: string;
  /** Present once anything reached the stand-in desktop's opener or BROWSER. */
  readonly desktopMarker: string;
  /** The parent environment the runs inherit from: the stand-in desktop's. */
  readonly parentEnv: Readonly<Record<string, string>>;
}

const opener = (marker: string) => `#!/bin/sh\necho "$0 $*" >> '${marker}'\nexit 0\n`;

export async function makeStage(worktree: string): Promise<Stage> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'hermetic-verify-'));
  const realHome = path.join(root, 'real-home');
  const project = path.join(root, 'project');
  const desktop = path.join(root, 'desktop', 'bin');
  const desktopMarker = path.join(root, 'desktop', 'opened.log');
  for (const dir of [realHome, project, desktop]) await mkdir(dir, { recursive: true });
  for (const name of ['xdg-open', 'real-browser']) {
    await writeFile(path.join(desktop, name), opener(desktopMarker), 'utf8');
    await chmod(path.join(desktop, name), 0o755);
  }
  const paths: PlantedPaths = { realHome, fakes: path.join(worktree, 'tests', 'support', 'hermetic', 'index.ts') };
  await writeFile(path.join(project, 'offender.test.mjs'), offenderNodeTest(paths), 'utf8');
  await writeFile(path.join(project, 'citizen.test.mjs'), citizenNodeTest(paths), 'utf8');
  await writeFile(path.join(project, 'offender.vitest.test.ts'), offenderVitest(paths), 'utf8');
  await writeFile(path.join(project, 'outsider.test.mjs'), outsiderNodeTest(paths), 'utf8');
  await writeFile(path.join(project, 'probe.cjs'), NET_PROBE, 'utf8');
  await writeFile(path.join(realHome, '.secret'), SECRET, 'utf8');
  await writeFile(path.join(project, 'package.json'), '{ "type": "module", "private": true }\n', 'utf8');
  await symlink(path.join(worktree, 'node_modules'), path.join(project, 'node_modules'));
  return {
    root,
    realHome,
    project,
    desktopMarker,
    parentEnv: {
      PATH: [desktop, process.env['PATH'] ?? ''].join(path.delimiter),
      HOME: realHome,
      DISPLAY: ':99',
      WAYLAND_DISPLAY: 'wayland-planted',
      DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, 'bus')}`,
      SSH_AUTH_SOCK: path.join(root, 'agent.sock'),
      GITHUB_TOKEN: 'ghp_planted_token_never_inherited_0000',
      BROWSER: path.join(desktop, 'real-browser'),
    },
  };
}

/** What a planted test saw (its env file), or null when it never ran. */
export async function seenEnv(stage: Stage, file: string): Promise<Record<string, string | null> | null> {
  const text = await readFile(path.join(stage.project, file), 'utf8').catch(() => null);
  return text === null ? null : (JSON.parse(text) as Record<string, string | null>);
}

export async function exists(file: string): Promise<boolean> {
  return readFile(file).then(
    () => true,
    () => false,
  );
}
