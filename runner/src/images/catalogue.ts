/**
 * The toolbox catalogue (A2.8): ready base images so common needs start warm, and the rule for building a layer on
 * one. Every image is pinned by DIGEST, never by a tag alone (a tag can move under a project; a digest cannot), and the
 * pin is checked here, so an entry without one cannot exist. The digests are the multi-architecture index digests
 * the registries answered on 2026-11-13; a refresh is a deliberate change to this file, reviewed like code.
 *
 * Where a build runs is the other half. A sandbox has NO network (`--network none`, § The sandbox: the LAN-reach hole
 * A0.1 closed), so a layer build that needs a download (`npm install`, `pip install`, `apt-get`, `cargo fetch`)
 * cannot run in it and is refused there; it runs on the RUNNER side instead, where the egress proxy (A4b.3, wave 4)
 * will record each download. Until that proxy exists a network-needing build has no place to run: it is refused with
 * that reason, and no setting opens the sandbox's network to make it pass.
 */

export const TOOLBOX_KINDS = ['node', 'python', 'rust', 'browser'] as const;
export type ToolboxKind = (typeof TOOLBOX_KINDS)[number];

export interface ToolboxImage {
  readonly id: string;
  readonly kind: ToolboxKind;
  readonly title: string;
  /** What is installed, one line (find_tools reads it). */
  readonly description: string;
  /** `registry/repo` without a tag or digest. */
  readonly repository: string;
  /** For people: the tag the digest was resolved from. */
  readonly tag: string;
  /** `sha256:<64 hex>`: what is actually pulled. */
  readonly digest: string;
  /** The package managers the image carries (what an install may use on top of it). */
  readonly managers: readonly PackageManager[];
}

export type PackageManager = 'npm' | 'pip' | 'apt' | 'cargo';

export const TOOLBOX_CATALOGUE: readonly ToolboxImage[] = [
  {
    id: 'node-22',
    kind: 'node',
    title: 'Node 22',
    description: 'Node.js 22 LTS on Debian bookworm (slim), with npm and corepack for pnpm and yarn.',
    repository: 'docker.io/library/node',
    tag: '22-bookworm-slim',
    digest: 'sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee',
    managers: ['npm', 'apt'],
  },
  {
    id: 'python-3.12',
    kind: 'python',
    title: 'Python 3.12',
    description: 'CPython 3.12 on Debian bookworm (slim), with pip and venv, for data work and scripts.',
    repository: 'docker.io/library/python',
    tag: '3.12-slim-bookworm',
    digest: 'sha256:935c3c5b12357a7e10caa9c1e6ca5692344d97cf229832ef584be2cec9fc03df',
    managers: ['pip', 'apt'],
  },
  {
    id: 'rust-1.90',
    kind: 'rust',
    title: 'Rust 1.90',
    description: 'The Rust 1.90 toolchain (cargo, rustc) on Debian bookworm (slim), for game and tool builds.',
    repository: 'docker.io/library/rust',
    tag: '1.90-slim-bookworm',
    digest: 'sha256:64232e656c058f4468e8d024e990acff04f0fd5a5c0a88a574dc37773d7325c9',
    managers: ['cargo', 'apt'],
  },
  {
    id: 'playwright-1.55',
    kind: 'browser',
    title: 'Playwright 1.55 with browsers',
    description: 'Playwright 1.55 with Chromium, Firefox and WebKit preinstalled on Ubuntu noble, for browser testing.',
    repository: 'mcr.microsoft.com/playwright',
    tag: 'v1.55.0-noble',
    digest: 'sha256:b27e719ecbfef153e13fd24e8341736733bf2658b229677eb21ff57ff5d7fb29',
    managers: ['npm', 'apt'],
  },
];

const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** The reference the runner pulls: always `repository@digest`. */
export function imageRef(image: ToolboxImage): string {
  return `${image.repository}@${image.digest}`;
}

/** Checks the whole catalogue: unique ids, a well-formed digest on each, no tag-only references. */
export function validateCatalogue(images: readonly ToolboxImage[] = TOOLBOX_CATALOGUE): readonly string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const image of images) {
    if (ids.has(image.id)) problems.push(`${image.id}: duplicate id`);
    ids.add(image.id);
    if (!DIGEST.test(image.digest)) problems.push(`${image.id}: the digest is not sha256:<64 hex>`);
    if (image.repository.includes('@') || image.repository.includes(':', image.repository.lastIndexOf('/')))
      problems.push(`${image.id}: the repository carries a tag or digest of its own`);
  }
  return problems;
}

export function findImage(id: string, images: readonly ToolboxImage[] = TOOLBOX_CATALOGUE): ToolboxImage | undefined {
  return images.find((image) => image.id === id);
}

// ── layer builds ──────────────────────────────────────────────────────────────────────────────────────────────

/** One step of a project's remembered setup: a command run on top of a base image. */
export interface SetupStep {
  readonly command: string;
}

const NETWORK_COMMANDS: readonly RegExp[] = [
  /(^|[\s;&|(])(npm|pnpm|yarn|npx)\s+(i|install|add|ci|update|dlx|exec|create)\b/,
  /(^|[\s;&|(])pip3?\s+(install|download)\b/,
  /(^|[\s;&|(])python3?\s+-m\s+pip\s+(install|download)\b/,
  /(^|[\s;&|(])(apt|apt-get)\s+(install|update|upgrade|dist-upgrade)\b/,
  /(^|[\s;&|(])cargo\s+(install|fetch|add|update|build|check)\b/,
  /(^|[\s;&|(])(curl|wget|git\s+clone|git\s+fetch|git\s+pull)\b/,
  /(^|[\s;&|(])npx\s+playwright\s+install\b/,
];

/** True when a step needs to reach a network (a package manager or a download). Conservative: unsure means yes. */
export function needsNetwork(step: SetupStep): boolean {
  return NETWORK_COMMANDS.some((pattern) => pattern.test(step.command));
}

export type BuildPlace = 'sandbox' | 'runner' | 'refused';

export interface LayerPlan {
  readonly place: BuildPlace;
  /** The steps that need a network, in order (empty for a `sandbox` plan). */
  readonly networkSteps: readonly SetupStep[];
  /** Why this place: one sentence a person or a model can read. */
  readonly reason: string;
}

export interface PlanOptions {
  /** The egress proxy (A4b.3) exists and records downloads: network builds may run on the runner side. */
  readonly egressProxy: boolean;
}

/**
 * Where a project's layer build runs. Steps that need no network run inside the sandbox (`--network none` holds);
 * steps that do run on the runner side, through the egress proxy, and only when there is one. With no proxy such a
 * build is REFUSED: the answer is never to open the sandbox's network.
 */
export function planLayerBuild(steps: readonly SetupStep[], options: PlanOptions): LayerPlan {
  const networkSteps = steps.filter(needsNetwork);
  if (networkSteps.length === 0) return { place: 'sandbox', networkSteps, reason: 'no step needs a network' };
  if (!options.egressProxy)
    return {
      place: 'refused',
      networkSteps,
      reason:
        'a step needs to download, the sandbox has no network, and no egress proxy is available to record the download; the sandbox is not opened to make it work',
    };
  return {
    place: 'runner',
    networkSteps,
    reason:
      'a step needs to download: it builds on the runner side, through the egress proxy, never inside the sandbox',
  };
}

/** The docker network mode a layer build's container gets: `none` for a sandbox build, the proxy's network on the runner. */
export function buildNetworkMode(place: BuildPlace): 'none' | 'egress-proxy' {
  if (place === 'sandbox') return 'none';
  if (place === 'runner') return 'egress-proxy';
  throw new Error('a refused build has no network mode');
}
