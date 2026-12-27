/**
 * The packages a lockfile pins (A4b.8), read offline: npm's `package-lock.json` (v1 `dependencies`, v2/v3
 * `packages`, which also carry each package's `license`) and pnpm's `pnpm-lock.yaml` (the keys of its `packages:`
 * section: `name@version` or `/name@version` or `/name/version`, peer suffixes dropped). pnpm's lockfile carries no
 * licence: those come from the tree's installed `node_modules/<name>/package.json` when present, else they are unknown.
 */

export interface LockedPackage {
  readonly name: string;
  readonly version: string;
  /** The declared licence when the lockfile carries it. */
  readonly licence: string | null;
}

export const LOCKFILES: ReadonlySet<string> = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml']);

function fromNpm(text: string): LockedPackage[] {
  const json = JSON.parse(text) as {
    readonly packages?: Readonly<Record<string, { readonly version?: string; readonly license?: unknown }>>;
    readonly dependencies?: Readonly<Record<string, unknown>>;
  };
  const out: LockedPackage[] = [];
  if (json.packages !== undefined) {
    for (const [key, entry] of Object.entries(json.packages)) {
      if (key === '' || entry.version === undefined) continue;
      const name = key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
      out.push({ name, version: entry.version, licence: typeof entry.license === 'string' ? entry.license : null });
    }
    return out;
  }
  const walk = (deps: Readonly<Record<string, unknown>> | undefined) => {
    for (const [name, raw] of Object.entries(deps ?? {})) {
      const entry = raw as { readonly version?: string; readonly dependencies?: Readonly<Record<string, unknown>> };
      if (typeof entry.version === 'string') out.push({ name, version: entry.version, licence: null });
      walk(entry.dependencies);
    }
  };
  walk(json.dependencies);
  return out;
}

const PNPM_KEY = /^\s{2}['"]?\/?((?:@[^/@\s]+\/)?[^/@\s'"]+)[@/]([0-9][^()'":\s]*)/;

function fromPnpm(text: string): LockedPackage[] {
  const out: LockedPackage[] = [];
  let inPackages = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) {
      inPackages = /^packages:\s*$/.test(line);
      continue;
    }
    if (!inPackages || !/^\s{2}\S/.test(line)) continue;
    const match = PNPM_KEY.exec(line);
    if (match?.[1] !== undefined && match[2] !== undefined)
      out.push({ name: match[1], version: match[2], licence: null });
  }
  return out;
}

/** The packages `text` pins, when `file` (its base name) is a lockfile this reads; [] otherwise or when malformed. */
export function lockedPackages(file: string, text: string): readonly LockedPackage[] {
  const base = file.slice(file.lastIndexOf('/') + 1);
  try {
    if (base === 'pnpm-lock.yaml') return fromPnpm(text);
    if (LOCKFILES.has(base)) return fromNpm(text);
  } catch {
    return [];
  }
  return [];
}
