/**
 * Lockfile reading (A5.12), pure: the packages a project resolved, from `package-lock.json` (v2/v3) or
 * `pnpm-lock.yaml`. Only name and version are read; nothing is run.
 */
export interface LockedPackage {
  readonly name: string;
  readonly version: string;
}

function fromNpm(text: string): readonly LockedPackage[] {
  const parsed = JSON.parse(text) as { packages?: Record<string, { version?: string }> };
  const out = new Map<string, LockedPackage>();
  for (const [key, entry] of Object.entries(parsed.packages ?? {})) {
    const at = key.lastIndexOf('node_modules/');
    if (at < 0 || entry.version === undefined) continue;
    const name = key.slice(at + 'node_modules/'.length);
    out.set(`${name}@${entry.version}`, { name, version: entry.version });
  }
  return [...out.values()];
}

function fromPnpm(text: string): readonly LockedPackage[] {
  const out = new Map<string, LockedPackage>();
  let inPackages = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) inPackages = line.startsWith('packages:');
    if (!inPackages) continue;
    const found = /^ {2}'?\/?((?:@[^/@\s]+\/)?[^/@\s]+)@(\d+\.\d+\.\d+[^\s:'()(]*)/.exec(line);
    if (found?.[1] !== undefined && found[2] !== undefined) {
      out.set(`${found[1]}@${found[2]}`, { name: found[1], version: found[2] });
    }
  }
  return [...out.values()];
}

/** The packages in `text`, by the file's name; an unknown file name or unreadable text reads as none. */
export function parseLockfile(path: string, text: string): readonly LockedPackage[] {
  try {
    if (path.endsWith('package-lock.json')) return fromNpm(text);
    if (path.endsWith('pnpm-lock.yaml')) return fromPnpm(text);
  } catch {
    return [];
  }
  return [];
}

/** A version change to write: `name` from `from` to `to`. */
export interface LockChange {
  readonly name: string;
  readonly from: string;
  readonly to: string;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `text` (the lockfile at `path`) with each change written in: in `package-lock.json` the entry's version (its
 * `resolved` and `integrity` dropped: the next install fetches the new one), in `pnpm-lock.yaml` every `name@from`.
 * Unknown files and entries are left as they are.
 */
export function applyUpgrades(path: string, text: string, changes: readonly LockChange[]): string {
  if (path.endsWith('package-lock.json')) {
    const parsed = JSON.parse(text) as { packages?: Record<string, Record<string, unknown>> };
    for (const [key, entry] of Object.entries(parsed.packages ?? {})) {
      const at = key.lastIndexOf('node_modules/');
      if (at < 0) continue;
      const name = key.slice(at + 'node_modules/'.length);
      const change = changes.find((c) => c.name === name && c.from === entry['version']);
      if (change === undefined) continue;
      entry['version'] = change.to;
      delete entry['resolved'];
      delete entry['integrity'];
    }
    return `${JSON.stringify(parsed, null, 2)}\n`;
  }
  if (path.endsWith('pnpm-lock.yaml')) {
    let out = text;
    for (const change of changes) {
      out = out.replace(
        new RegExp(`(^|[\\s'/])${escape(change.name)}@${escape(change.from)}(?![\\w.-])`, 'gm'),
        (_match, lead: string) => `${lead}${change.name}@${change.to}`,
      );
    }
    return out;
  }
  return text;
}

/** `package.json` with an exact, `^` or `~` range on `from` moved to `to` (other ranges are left alone). */
export function bumpManifest(text: string, changes: readonly LockChange[]): string {
  const parsed = JSON.parse(text) as Record<string, unknown>;
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const deps = parsed[field];
    if (typeof deps !== 'object' || deps === null) continue;
    const table = deps as Record<string, unknown>;
    for (const change of changes) {
      const range = table[change.name];
      if (typeof range !== 'string') continue;
      const match = /^([~^]?)(.+)$/.exec(range);
      if (match?.[2] === change.from) table[change.name] = `${match[1] ?? ''}${change.to}`;
    }
  }
  return `${JSON.stringify(parsed, null, 2)}\n`;
}
