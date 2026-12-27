/**
 * Building a project's demo site (P.9): the project's own `build` script when it has one (run in the machine's
 * sandbox when the person has it on, directly when they turned it off or the machine cannot make one: the same rule as
 * the agent's commands, ../../sessions/local-sandbox.ts), else a plain static project (an `index.html` at its root) is
 * taken as it is. The site is read from the build's output folder, regular files only (a link is never followed),
 * under the hub's caps, and its pages' root-absolute asset paths are made relative so the hub can serve it under any
 * path.
 *
 * A build that needs `npm install` is refused (`needs-install`) unless the person opted in, for that one publish, to the
 * network it takes (`network`): the install then runs in the same kind of sandbox with egress to the npm registries
 * alone (blocks of the project and its organization removed, `installEgress`), and the build after it has none again.
 */
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { lstat, readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { openStreamSandbox, type HostPort } from '../../sandboxes/local-stream.ts';
import { hostMatches } from '../../governance/rules.ts';
import { governedEgressOf } from '../../sandbox-egress/policy.ts';
import type { OpenProject } from '../../code/workspace.ts';
import { PACKAGE_REGISTRIES } from '../../../../runner/src/egress/registries.ts';
import { sandboxArgs, sandboxChoice, type SandboxChoice } from '../../sessions/local-sandbox.ts';
import type { AppServices } from '../../../core/module.ts';
import { bytesSource, relativizeCss, relativizeHtml, type ZipSource } from './zip.ts';
import { transferSeams } from './seams.ts';

/** Why a build could not be sent (the reply's error code is `code`). */
export class BuildRefusal extends Error {
  readonly code:
    | 'no-build'
    | 'build-failed'
    | 'needs-install'
    | 'network-refused'
    | 'no-index'
    | 'too-large'
    | 'too-many-files'
    | 'unsafe';
  constructor(code: BuildRefusal['code'], message: string) {
    super(message);
    this.name = 'BuildRefusal';
    this.code = code;
  }
}

export interface BuildInput {
  /** The project's folder. */
  readonly dir: string;
  readonly sandbox: SandboxChoice;
  readonly signal: AbortSignal;
  /**
   * Set only when the person opted into the network for this publish: where the dependency install may connect (the
   * npm registries minus every block). Absent: no install, and a build that needs one is refused as `needs-install`.
   */
  readonly network?: { readonly egress: readonly HostPort[] };
}

/** The dependency install a network build runs first (a test gives it a scripted one). */
export type InstallRunner = (
  input: BuildInput & { readonly network: { readonly egress: readonly HostPort[] } },
) => Promise<void>;

/** Builds the project; answers the folder that holds the finished site. */
export type BuildRunner = (input: BuildInput) => Promise<{ readonly outDir: string }>;

const OUTPUTS = ['dist', 'build', 'out', 'public', '.output/public'] as const;
const BUILD_TIMEOUT_MS = 10 * 60_000;
const SKIP = new Set(['.git', 'node_modules', '.cc', '.cc-builds']);

const exists = (target: string) =>
  stat(target).then(
    (info) => info,
    () => null,
  );

async function packageScripts(dir: string): Promise<Readonly<Record<string, unknown>>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    const scripts = (parsed as { scripts?: unknown }).scripts;
    return typeof scripts === 'object' && scripts !== null ? (scripts as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A project that declares dependencies but has no `node_modules` (the sandboxed build cannot install them). */
async function needsInstall(dir: string): Promise<boolean> {
  try {
    const parsed = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
    };
    const declared = Object.keys(parsed.dependencies ?? {}).length + Object.keys(parsed.devDependencies ?? {}).length;
    return declared > 0 && (await exists(path.join(dir, 'node_modules'))) === null;
  } catch {
    return false;
  }
}

function run(command: string, args: readonly string[], dir: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = spawn(command, [...args], { cwd: dir, env, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-4000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => child.kill('SIGKILL'), BUILD_TIMEOUT_MS);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

/** What an install writes: its own cache in the sandbox's private /tmp (never the person's home). */
const INSTALL_ENV = {
  npm_config_cache: '/tmp/npm-cache',
  npm_config_audit: 'false',
  npm_config_fund: 'false',
} as const;

/**
 * `npm install` in the project folder. Sandboxed: the same bubblewrap namespace as the build (project folder writable,
 * the rest read-only) but its network is a CONNECT proxy that opens a tunnel to `egress` only; direct (the sandbox is
 * off or unavailable): a plain `npm install`, as the person's own machine does.
 */
export const runInstall: InstallRunner = async ({ dir, sandbox, signal, network }) => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...INSTALL_ENV };
  if (sandbox.kind === 'sandboxed') {
    const command = 'npm install --no-audit --no-fund';
    const { child } = await openStreamSandbox({
      tool: sandbox.tool,
      command: '/bin/sh',
      args: ['-c', command],
      cwd: dir,
      env: { PATH: process.env['PATH'] ?? '/usr/bin:/bin', HOME: '/tmp', ...INSTALL_ENV },
      writable: [dir],
      readable: [],
      hidden: [],
      files: [],
      loopback: [],
      egress: network.egress,
      expose: [],
      stdio: ['ignore', 'pipe', 'pipe'],
      signal,
      timeout: BUILD_TIMEOUT_MS,
    });
    let output = '';
    const keep = (chunk: Buffer) => {
      output = (output + chunk.toString('utf8')).slice(-4000);
    };
    child.stdout?.on('data', keep);
    child.stderr?.on('data', keep);
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    if (code !== 0)
      throw new BuildRefusal(
        'build-failed',
        `Installing the dependencies failed (exit ${String(code)}): ${output.slice(-600)}`,
      );
    return;
  }
  const result = await run('npm', ['install', '--no-audit', '--no-fund'], dir, env, signal).catch((error: unknown) => {
    throw new BuildRefusal(
      'build-failed',
      `The install could not start: ${error instanceof Error ? error.message : 'unknown'}`,
    );
  });
  if (result.code !== 0)
    throw new BuildRefusal(
      'build-failed',
      `Installing the dependencies failed (exit ${String(result.code)}): ${result.output.slice(-600)}`,
    );
};

/**
 * Where an opted-in install may connect: the npm registries, less what the project's own blocks and its
 * organization's governance blocks cover. Nothing left (every registry blocked) is a refusal by name.
 */
export async function installEgress(
  services: AppServices,
  project: Pick<OpenProject, 'id' | 'place' | 'settings'>,
): Promise<readonly HostPort[]> {
  const governed = await governedEgressOf(services, project);
  if (governed.registriesOff)
    throw new BuildRefusal('network-refused', 'Package registries are blocked for this project or its organization.');
  const blocked = [...project.settings.networkBlock, ...governed.hosts].map((host) => host.replace(/^\*\./, ''));
  const npm = PACKAGE_REGISTRIES.find((group) => group.manager === 'npm')?.hosts ?? [];
  const hosts = npm.filter((host) => !blocked.some((domain) => hostMatches(domain, host)));
  if (hosts.length === 0)
    throw new BuildRefusal('network-refused', 'The npm registries are blocked for this project or its organization.');
  return hosts.map((host) => ({ host, port: 443 }));
}

/** The real runner: `npm run build` (sandboxed when asked) then the first output folder with an `index.html`. */
export const runBuildCommand: BuildRunner = async (input) => {
  const { dir, sandbox, signal } = input;
  const scripts = await packageScripts(dir);
  if (typeof scripts['build'] === 'string') {
    // Opted into the network for this publish: install what the project declares first (and only if it needs it).
    if (input.network !== undefined && (await needsInstall(dir)))
      await transferSeams.install({ ...input, network: input.network });
    // A relative base for the tools that read one; whatever else is left absolute is rewritten when the site is read.
    const env: NodeJS.ProcessEnv = { ...process.env, PUBLIC_URL: '.', BASE_URL: './', VITE_BASE: './' };
    const [command, args] =
      sandbox.kind === 'sandboxed'
        ? [sandbox.tool, [...sandboxArgs(dir), '--chdir', dir, '--', '/bin/sh', '-c', 'npm run build']]
        : ['npm', ['run', 'build']];
    const result = await run(command, args, dir, env, signal).catch((error: unknown) => {
      throw new BuildRefusal(
        'build-failed',
        `The build could not start: ${error instanceof Error ? error.message : 'unknown'}`,
      );
    });
    if (result.code !== 0) {
      if (sandbox.kind === 'sandboxed' && (await needsInstall(dir)))
        throw new BuildRefusal(
          'needs-install',
          'This project needs its dependencies installed first (npm install): the build runs in a sandbox with no network, so it cannot fetch them. Install them in the project folder, then publish again.',
        );
      throw new BuildRefusal(
        'build-failed',
        `The build failed (exit ${String(result.code)}): ${result.output.slice(-600)}`,
      );
    }
    for (const candidate of OUTPUTS) {
      const out = path.join(dir, candidate);
      if ((await exists(path.join(out, 'index.html')))?.isFile() === true) return { outDir: out };
    }
    throw new BuildRefusal('no-index', 'The build finished but left no index.html in dist, build, out or public.');
  }
  if ((await exists(path.join(dir, 'index.html')))?.isFile() === true) return { outDir: dir };
  throw new BuildRefusal('no-build', 'This project has no build script and no index.html at its root.');
};

/** What the machine does with commands: LOCAL_SANDBOX, and whether it can make the sandbox. */
export const sandboxOf = (services: AppServices): Promise<SandboxChoice> =>
  sandboxChoice(services.config.LOCAL_SANDBOX === 'off' ? 'off' : 'on');

/** Rewritten pages and stylesheets are read whole; past this they travel as they are (no real page is this big). */
const REWRITE_MAX_BYTES = 16 * 1024 * 1024;
/** Already compressed: stored in the zip without trying deflate. */
const PACKED =
  /\.(png|jpe?g|gif|webp|avif|ico|mp4|webm|mov|m4v|mp3|m4a|ogg|opus|flac|zip|gz|tgz|br|zst|xz|7z|woff2?|pdf)$/i;

/**
 * The finished site's files as zip sources: regular files only, at most 10,000 and `maxBytes` in all (their sizes are
 * summed before anything is read, so a site over what the hub takes is refused before it is packed or sent), pages and
 * stylesheets made relative. Nothing is read here: each source is streamed when the zip is written.
 */
export async function listSite(
  outDir: string,
  limits: { readonly maxBytes: number },
  /** The project's own data folder (its plans, knowledge, scratch): never published (2026-11-26: it was). */
  dataFolder?: string,
): Promise<readonly ZipSource[]> {
  const files: { readonly path: string; readonly full: string; readonly size: number }[] = [];
  let bytes = 0;
  const queue: string[] = [''];
  while (queue.length > 0) {
    const rel = queue.pop() ?? '';
    for (const entry of await readdir(path.join(outDir, rel), { withFileTypes: true })) {
      const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name) && !(rel === '' && entry.name === dataFolder)) queue.push(child);
        continue;
      }
      const full = path.join(outDir, child);
      if (!entry.isFile()) continue;
      const info = await lstat(full);
      if (info.isSymbolicLink() || !info.isFile()) continue;
      if (files.length >= 10_000) throw new BuildRefusal('too-many-files', 'A demo build holds at most 10,000 files.');
      bytes += info.size;
      if (bytes > limits.maxBytes)
        throw new BuildRefusal(
          'too-large',
          `The site is over ${String(Math.floor(limits.maxBytes / (1024 * 1024)))} MiB, the most the hub takes; nothing was sent.`,
        );
      files.push({ path: child, full, size: info.size });
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : 1));
  if (!files.some((file) => file.path === 'index.html'))
    throw new BuildRefusal('no-index', 'The site has no index.html.');
  const sources: ZipSource[] = [];
  for (const file of files) {
    const isHtml = /\.html?$/i.test(file.path);
    const isCss = /\.css$/i.test(file.path);
    if (transferSeams.relativeAssetBase() && (isHtml || isCss) && file.size <= REWRITE_MAX_BYTES) {
      const text = (await readFile(file.full)).toString('utf8');
      const rewritten = Buffer.from(isHtml ? relativizeHtml(text, file.path) : relativizeCss(text, file.path), 'utf8');
      sources.push({ path: file.path, open: bytesSource(rewritten), packed: false });
    } else {
      sources.push({ path: file.path, open: () => createReadStream(file.full), packed: PACKED.test(file.path) });
    }
  }
  return sources;
}
