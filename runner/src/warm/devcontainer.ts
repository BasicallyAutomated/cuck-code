/**
 * An imported `.devcontainer/devcontainer.json`, honoured where the runner's rules allow (A3.18). The file is the
 * project's, so nothing in it can loosen the sandbox: the template (../template.ts) still decides the user, the mounts,
 * the capabilities and the network. What it CAN set, and how:
 *
 *   image            the warm image's base, when it is pinned by digest and already on this runner (the runner pulls
 *                    nothing a project names); otherwise the profile's own image, with the reason
 *   containerEnv     variables baked into the warm image (literal values; never PATH, HOME or a proxy variable)
 *   remoteEnv        the same, applied after containerEnv (a value using `${…}` substitution is skipped)
 *   onCreateCommand  run once in the warm build, as root, through the egress proxy (a string runs in `sh -c`, an array
 *                    as argv, an object's entries each)
 *
 * Everything else is listed as ignored with why (a Dockerfile build, features, the lifecycle commands that need the
 * workspace, users, ports, mounts, run arguments), so the person sees what was and was not honoured.
 */
import { IMAGE_REF } from '../config.ts';
import { readProjectFile } from './files.ts';
import { sha256 } from './manifests.ts';

export const DEVCONTAINER_PATHS = ['.devcontainer/devcontainer.json', '.devcontainer.json'] as const;

/** A command to run in the build: `sh -c` text or an argv. */
export type BuildCommand = { readonly shell: string } | { readonly argv: readonly string[] };

export interface Devcontainer {
  /** Which file was read, or null when the project has none. */
  readonly path: string | null;
  /** The file's hash (part of the warm key), or null. */
  readonly hash: string | null;
  /** The base image to build on, when honoured. */
  readonly image: string | null;
  readonly env: Readonly<Record<string, string>>;
  readonly onCreate: readonly BuildCommand[];
  readonly honoured: readonly string[];
  readonly ignored: readonly { readonly field: string; readonly reason: string }[];
  /** Why the file could not be used at all (unreadable, not JSON), or null. */
  readonly error: string | null;
}

export const NO_DEVCONTAINER: Devcontainer = {
  path: null,
  hash: null,
  image: null,
  env: {},
  onCreate: [],
  honoured: [],
  ignored: [],
  error: null,
};

const IGNORED: Readonly<Record<string, string>> = {
  build: 'a Dockerfile build is not run; set "image" to one pinned by digest',
  dockerFile: 'a Dockerfile build is not run; set "image" to one pinned by digest',
  dockerComposeFile: 'compose projects are not run; one sandbox per project',
  features: 'features are not installed; put what they add in onCreateCommand',
  postCreateCommand: 'needs the workspace; run it in a session instead',
  updateContentCommand: 'needs the workspace; run it in a session instead',
  postStartCommand: 'needs the workspace; run it in a session instead',
  postAttachCommand: 'needs the workspace; run it in a session instead',
  initializeCommand: 'runs on the host; the runner never runs a project command on the host',
  remoteUser: 'the sandbox always runs as the runner’s own user',
  containerUser: 'the sandbox always runs as the runner’s own user',
  forwardPorts: 'ports are forwarded by previews, per request',
  appPort: 'ports are forwarded by previews, per request',
  mounts: 'the project folder is the only mount',
  workspaceMount: 'the project folder is always /work',
  workspaceFolder: 'the project folder is always /work',
  runArgs: 'the runner’s template decides every container option',
  privileged: 'the runner’s template decides every container option',
  capAdd: 'the runner’s template decides every container option',
  securityOpt: 'the runner’s template decides every container option',
  init: 'the runner’s template decides every container option',
};

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const RESERVED_ENV = new Set(['PATH', 'HOME', 'NODE_PATH', 'NO_PROXY', 'no_proxy']);
const isProxyVar = (name: string) => /^(https?|all|ftp)_proxy$/i.test(name);
const MAX_ENV = 64;
const MAX_ENV_VALUE = 4096;
const MAX_COMMANDS = 16;

/** JSON with comments and trailing commas (the devcontainer dialect) as plain JSON. */
export function stripJsonc(text: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (inString) {
      out += char;
      if (char === '\\') {
        out += next;
        i += 1;
      } else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      out += char;
    } else if (char === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      out += '\n';
    } else if (char === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
      i += 1;
    } else out += char;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function commandsOf(value: unknown): BuildCommand[] | null {
  if (typeof value === 'string') return value.trim() === '' ? [] : [{ shell: value }];
  if (Array.isArray(value)) {
    if (value.length === 0 || !value.every((item): item is string => typeof item === 'string')) return null;
    return [{ argv: value }];
  }
  if (typeof value === 'object' && value !== null) {
    const out: BuildCommand[] = [];
    for (const inner of Object.values(value)) {
      const commands = commandsOf(inner);
      if (commands === null) return null;
      out.push(...commands);
    }
    return out;
  }
  return null;
}

/**
 * Reads and interprets the project's devcontainer. `available` answers whether an image reference is already on this
 * runner (the runner never pulls one a project names).
 */
export async function readDevcontainer(
  projectDir: string,
  available: (ref: string) => Promise<boolean>,
): Promise<Devcontainer> {
  for (const candidate of DEVCONTAINER_PATHS) {
    const file = await readProjectFile(projectDir, candidate);
    if (file.kind === 'absent') continue;
    if (file.kind === 'refused') return { ...NO_DEVCONTAINER, path: candidate, error: file.reason };
    return interpretDevcontainer(candidate, file.text, available);
  }
  return NO_DEVCONTAINER;
}

export async function interpretDevcontainer(
  path: string,
  text: string,
  available: (ref: string) => Promise<boolean>,
): Promise<Devcontainer> {
  const hash = sha256(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripJsonc(text));
  } catch {
    return { ...NO_DEVCONTAINER, path, hash, error: 'not valid JSON (comments and trailing commas are fine)' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ...NO_DEVCONTAINER, path, hash, error: 'not a JSON object' };
  }
  const record = parsed as Readonly<Record<string, unknown>>;
  const honoured: string[] = [];
  const ignored: { field: string; reason: string }[] = [];
  let image: string | null = null;
  const rawImage = record['image'];
  if (rawImage !== undefined) {
    if (typeof rawImage !== 'string' || !IMAGE_REF.test(rawImage)) {
      ignored.push({ field: 'image', reason: 'not pinned by digest (name@sha256:…); the profile’s image is used' });
    } else if (!(await available(rawImage))) {
      ignored.push({ field: 'image', reason: 'not on this runner, which pulls nothing a project names' });
    } else {
      image = rawImage;
      honoured.push('image');
    }
  }
  const env: Record<string, string> = {};
  for (const field of ['containerEnv', 'remoteEnv'] as const) {
    const value = record[field];
    if (value === undefined) continue;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      ignored.push({ field, reason: 'not an object of names to values' });
      continue;
    }
    let skipped = 0;
    for (const [name, raw] of Object.entries(value)) {
      const ok =
        typeof raw === 'string' &&
        ENV_NAME.test(name) &&
        !RESERVED_ENV.has(name) &&
        !isProxyVar(name) &&
        raw.length <= MAX_ENV_VALUE &&
        !raw.includes('${') &&
        (name in env || Object.keys(env).length < MAX_ENV);
      if (ok) env[name] = raw;
      else skipped += 1;
    }
    honoured.push(field);
    if (skipped > 0)
      ignored.push({ field, reason: `${String(skipped)} variable(s) skipped (reserved, substituted or too long)` });
  }
  let onCreate: BuildCommand[] = [];
  if (record['onCreateCommand'] !== undefined) {
    const commands = commandsOf(record['onCreateCommand']);
    if (commands === null || commands.length > MAX_COMMANDS) {
      ignored.push({ field: 'onCreateCommand', reason: 'not a string, an argv or an object of them' });
    } else {
      onCreate = commands;
      honoured.push('onCreateCommand');
    }
  }
  for (const field of Object.keys(record)) {
    const reason = IGNORED[field];
    if (reason !== undefined) ignored.push({ field, reason });
  }
  return { path, hash, image, env, onCreate, honoured, ignored, error: null };
}
