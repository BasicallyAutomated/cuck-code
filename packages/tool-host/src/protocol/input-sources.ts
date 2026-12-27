/**
 * Which folders a device may NEVER use as a local-input source (devices D7; hub-linked workers, 2026-11-21:
 *). Pure: no I/O, no
 * platform calls, so the server (refusing a source when a person sets it for a built-in worker,
 * src/api/contract/worktrees.ts › SetDeviceInputSourceRequest), the TypeScript worker and the tests all run the SAME
 * function. The Rust worker (the tool host built into the AutoHUB agent) mirrors it rule for rule and runs the same
 * table of cases, ./input-sources.cases.json (it can read that file with `include_str!` from a checkout of this repo).
 *
 * Why it exists: a CLI worker's sources are typed on the device itself (`{command} tree inputs set`) and never leave
 * it. A built-in worker has no CLI, so its sources are set from the server and arrive in `tree.create`
 * (./worker-trees.ts › TreeCreateMessage.source). A server (or anyone holding it) must not be able to point a
 * source at a system or credential folder and have its contents linked into a working tree an agent then reads.
 *
 * The rules, on the path as written (lexically: `.` and `..` resolved, repeated and trailing separators dropped):
 *
 *  - malformed:      empty, longer than INPUT_SOURCE_MAX_CHARS, a NUL byte, a Windows device path (`\\.\…`)
 *  - not-absolute:   relative paths (`RawAssets`, `~/discs`: `~` is not expanded, the person types the real folder)
 *  - root:           a filesystem root (`/`, `C:\`) — never a source, it holds everything below
 *  - system:         POSIX `/etc`, `/root`, `/var/lib`, `/proc`, `/sys`, `/dev`, `/boot` (and macOS's `/System`,
 *                    `/private/etc`, `/private/var/root`) and everything below them; on Windows any drive's
 *                    `\Windows` and `\Program Files*` (`Program Files`, `Program Files (x86)`, …) and below
 *  - credentials:    any path with a `.ssh`, `.gnupg`, `.aws`, `.kube` or `.docker` segment
 *  - keyring:        keyring and secret-store folders (`.local/share/keyrings`, `.local/share/kwalletd`,
 *                    `.gnome2/keyrings`, `.password-store`, macOS `Library/Keychains`, Windows
 *                    `AppData\…\Microsoft\Credentials`, `…\Microsoft\Protect`, `…\Microsoft\Vault`, `…\Microsoft\Crypto`)
 *                    and below
 *  - browser-profile: the profile roots of Chrome, Chromium, Firefox, Edge and Safari on Linux, macOS and Windows
 *                    (`.config/google-chrome`, `.mozilla`, `Library/Safari`, `AppData\Local\Google\Chrome\User Data`,
 *                    the snap and Flatpak homes, …) and below
 *  - worker-data:    one of the worker's own data folders (`ctx.ownDataDirs`: the worker's folder, and for the
 *                    built-in worker the AutoHUB agent's data root, which holds its device keys) or anything below
 *
 * Folder names are compared without regard to case on every platform for the credential, keyring and browser rules
 * (refusing `/home/x/.SSH` on Linux costs nothing), and for every rule on Windows and macOS (case-insensitive
 * filesystems). An ANCESTOR of a forbidden folder (`/home/riley`) is allowed as a source ROOT: what reaches a tree is
 * `root + declared input`, so the caller checks that joined path with `inputLocationRefusal`, which also refuses a
 * folder that holds a forbidden one (a per-input folder is linked whole, so it is a location too).
 *
 * What the caller must do beyond this function (each a rule the worker lanes carry):
 *  1. check the source folder AND every resolved input location under it (the source joined with each declared input
 *     path, and each glob match), so a project declaring the input `.ssh` cannot reach `<source>/.ssh`;
 *  2. on the device, check the REAL path too (after resolving symlinks): a symlink must not launder a forbidden
 *     folder (`/srv/discs -> /etc`). The server can only check the path as written;
 *  3. refuse silently-as-missing on the device (an input it will not provide is reported in `missingInputs`, never
 *     fatal), and refuse with `validation` on the server (the person sees which rule).
 */

/** How a path is read: Windows (`\` or `/`, drive letters, UNC, case-insensitive), macOS (case-insensitive) or POSIX. */
export type InputSourcePlatform = 'linux' | 'macos' | 'windows';

export interface InputSourceContext {
  /**
   * The DEVICE's platform, as its worker reports `os` (`linux`, `macos`, `windows`: MachineEntry.os), not the server's.
   * A device reporting anything else is read as `linux` (POSIX paths, case-sensitive) by the server's check.
   */
  readonly platform: InputSourcePlatform;
  /**
   * The worker's own folders, absolute on that device: its data folder (`<data_root>/code-worker` for the built-in
   * worker, `<config dir>/worker` for the CLI) and, for the built-in worker, the AutoHUB agent's data root. Empty when
   * the caller does not know them (the server): the device applies them.
   */
  readonly ownDataDirs: readonly string[];
}

export const INPUT_SOURCE_REFUSALS = [
  'malformed',
  'not-absolute',
  'root',
  'system',
  'credentials',
  'keyring',
  'browser-profile',
  'worker-data',
] as const;
export type InputSourceRefusal = (typeof INPUT_SOURCE_REFUSALS)[number];

/** The longest source path accepted (Windows' long-path ceiling is far above it; 1024 is plenty for a real folder). */
export const INPUT_SOURCE_MAX_CHARS = 1024;

interface ParsedPath {
  /** `''` for POSIX `/`, `c:` for a drive, `//host/share` for UNC (lower-cased on Windows). */
  readonly root: string;
  readonly segments: readonly string[];
}

/** Splits an absolute path into its root and resolved segments; null when not absolute; 'malformed' when unusable. */
function parse(path: string, platform: InputSourcePlatform): ParsedPath | null | 'malformed' {
  if (path === '' || path.length > INPUT_SOURCE_MAX_CHARS || path.includes('\0')) return 'malformed';
  let rest: string;
  let root: string;
  // Segments an administrative share stands for (`\\host\ADMIN$` is the system folder): never popped by `..`.
  let fixed: readonly string[] = [];
  if (platform === 'windows') {
    let text = path.replaceAll('\\', '/');
    if (text.startsWith('//./')) return 'malformed';
    if (/^\/\/\?\/unc\//i.test(text)) text = `//${text.slice('//?/UNC/'.length)}`;
    else if (text.startsWith('//?/')) text = text.slice('//?/'.length);
    const drive = /^([A-Za-z]):(\/|$)/.exec(text);
    if (drive?.[1] !== undefined) {
      root = `${drive[1]}:`;
      rest = text.slice(2);
    } else {
      const unc = /^\/\/([^/]+)\/([^/]+)/.exec(text);
      if (unc?.[1] === undefined || unc[2] === undefined) return null;
      const share = adminShare(unc[2]);
      root = share?.root ?? `//${unc[1]}/${unc[2]}`;
      fixed = share?.under ?? [];
      rest = text.slice(unc[0].length);
    }
  } else {
    if (!path.startsWith('/')) return null;
    root = '';
    rest = path;
  }
  const segments: string[] = [];
  for (const part of rest.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') segments.pop();
    else segments.push(part);
  }
  return { root: platform === 'windows' ? root.toLowerCase() : root, segments: [...fixed, ...segments] };
}

/**
 * A Windows administrative share read as the folder it is (review F2): `\\localhost\C$\…`, `\\127.0.0.1\C$\…` or
 * the machine's own name reach the local drive as `C:\…`, so the drive's rules apply to them, on any host (a NAS never
 * offers `C$`; a share someone made hidden, `games$`, is not one of these). `ADMIN$` and `PRINT$` are the system folder.
 */
function adminShare(share: string): { readonly root: string; readonly under: readonly string[] } | null {
  const lower = share.toLowerCase();
  if (/^[a-z]\$$/.test(lower)) return { root: `${lower.charAt(0)}:`, under: [] };
  if (lower === 'admin$' || lower === 'print$') return { root: 'c:', under: ['Windows'] };
  return null;
}

const fold = (segment: string): string => segment.toLowerCase();

/** Whether `segments` starts with `prefix` (compared folded when `insensitive`). */
function startsWith(segments: readonly string[], prefix: readonly string[], insensitive: boolean): boolean {
  if (prefix.length > segments.length) return false;
  return prefix.every((part, index) => {
    const own = segments[index] ?? '';
    return insensitive ? fold(own) === fold(part) : own === part;
  });
}

/** Whether `needle` appears as consecutive segments anywhere in `segments` (always folded). */
function containsRun(segments: readonly string[], needle: readonly string[]): boolean {
  const folded = segments.map(fold);
  const want = needle.map(fold);
  for (let start = 0; start + want.length <= folded.length; start += 1) {
    if (want.every((part, index) => folded[start + index] === part)) return true;
  }
  return false;
}

const POSIX_SYSTEM: readonly (readonly string[])[] = [
  ['etc'],
  ['root'],
  ['var', 'lib'],
  ['proc'],
  ['sys'],
  ['dev'],
  ['boot'],
  // macOS: /etc is /private/etc, root's home is /private/var/root.
  ['System'],
  ['private', 'etc'],
  ['private', 'var', 'root'],
];

const CREDENTIAL_SEGMENTS: readonly string[] = ['.ssh', '.gnupg', '.aws', '.kube', '.docker'];

const KEYRINGS: readonly (readonly string[])[] = [
  ['.local', 'share', 'keyrings'],
  ['.local', 'share', 'kwalletd'],
  ['.gnome2', 'keyrings'],
  ['.password-store'],
  ['Library', 'Keychains'],
  ['Microsoft', 'Credentials'],
  ['Microsoft', 'Protect'],
  ['Microsoft', 'Vault'],
  ['Microsoft', 'Crypto'],
];

const BROWSER_PROFILES: readonly (readonly string[])[] = [
  // Brave's profile root on every platform (`.config/BraveSoftware`, `Application Support/BraveSoftware`,
  // `AppData\Local\BraveSoftware`).
  ['BraveSoftware'],
  // Linux (and the snap / Flatpak homes, whose profiles also sit under `.mozilla` or `.config/<browser>`).
  ['.mozilla'],
  ['.config', 'google-chrome'],
  ['.config', 'google-chrome-beta'],
  ['.config', 'google-chrome-unstable'],
  ['.config', 'chromium'],
  ['.config', 'microsoft-edge'],
  ['.config', 'microsoft-edge-beta'],
  ['.config', 'microsoft-edge-dev'],
  ['.config', 'vivaldi'],
  ['.config', 'vivaldi-snapshot'],
  ['.config', 'opera'],
  ['.config', 'opera-beta'],
  ['snap', 'brave'],
  ['snap', 'opera'],
  ['.var', 'app', 'com.brave.Browser'],
  ['.var', 'app', 'com.vivaldi.Vivaldi'],
  ['.var', 'app', 'com.opera.Opera'],
  ['snap', 'chromium'],
  ['snap', 'firefox'],
  ['.var', 'app', 'org.mozilla.firefox'],
  ['.var', 'app', 'org.chromium.Chromium'],
  ['.var', 'app', 'com.google.Chrome'],
  ['.var', 'app', 'com.microsoft.Edge'],
  // macOS.
  ['Library', 'Application Support', 'Google', 'Chrome'],
  ['Library', 'Application Support', 'Chromium'],
  ['Library', 'Application Support', 'Microsoft Edge'],
  ['Library', 'Application Support', 'Firefox'],
  ['Library', 'Application Support', 'Vivaldi'],
  ['Library', 'Application Support', 'com.operasoftware.Opera'],
  ['Library', 'Safari'],
  ['Library', 'Containers', 'com.apple.Safari'],
  ['Library', 'Cookies'],
  // Windows (under AppData\Local or AppData\Roaming).
  ['Google', 'Chrome', 'User Data'],
  ['Chromium', 'User Data'],
  ['Microsoft', 'Edge', 'User Data'],
  ['Mozilla', 'Firefox'],
  ['Vivaldi', 'User Data'],
  ['Opera Software'],
];

/**
 * Why `path` may not be a local-input source on a device of `ctx.platform`, or null when it may. See the file's
 * header for the rules and for what the caller must still check (the joined input paths, the real path).
 */
export function inputSourceRefusal(path: string, ctx: InputSourceContext): InputSourceRefusal | null {
  const parsed = parse(path, ctx.platform);
  if (parsed === 'malformed') return 'malformed';
  if (parsed === null) return 'not-absolute';
  const { segments } = parsed;
  const insensitive = ctx.platform !== 'linux';
  const drive = /^[a-z]:$/.test(parsed.root);
  if (segments.length === 0 && (parsed.root === '' || drive)) return 'root';
  if (ctx.platform === 'windows') {
    const top = fold(segments[0] ?? '');
    if (drive && (top === 'windows' || top.startsWith('program files'))) return 'system';
  } else if (POSIX_SYSTEM.some((prefix) => startsWith(segments, prefix, insensitive))) return 'system';
  if (segments.some((segment) => CREDENTIAL_SEGMENTS.includes(fold(segment)))) return 'credentials';
  if (KEYRINGS.some((run) => containsRun(segments, run))) return 'keyring';
  if (BROWSER_PROFILES.some((run) => containsRun(segments, run))) return 'browser-profile';
  for (const own of ctx.ownDataDirs) {
    const dir = parse(own, ctx.platform);
    if (dir === null || dir === 'malformed') continue;
    if (dir.root === parsed.root && startsWith(segments, dir.segments, insensitive)) return 'worker-data';
  }
  return null;
}

/** Whether `segments` is a STRICT prefix of `of` (compared folded when `insensitive`). */
const strictlyAbove = (segments: readonly string[], of: readonly string[], insensitive: boolean): boolean =>
  segments.length < of.length && startsWith(of, segments, insensitive);

/** Whether the last segments of `segments` are the first (not all) of `run`: the folder holds that run (folded). */
function holdsRun(segments: readonly string[], run: readonly string[]): boolean {
  const folded = segments.map(fold);
  for (let take = 1; take < run.length; take += 1) {
    if (take > folded.length) return false;
    const tail = folded.slice(folded.length - take);
    if (tail.every((part, index) => part === fold(run[index] ?? ''))) return true;
  }
  return false;
}

/**
 * Why a LOCATION may not be linked (or copied) into a tree whole, or null when it may (review F1): the folder for one
 * declared input (`paths`) and every `<root>/<declared input>`. Everything `inputSourceRefusal` refuses, plus a folder
 * that HOLDS a refused one, since linking it brings everything under it along:
 *
 *  - system:          an ancestor of a system folder (`/var`, `/private/var`); on Windows a drive's `\ProgramData`
 *  - credentials:     a home folder or the folder of homes (`/home`, `/home/<x>`, `/Users`, `/Users/<x>`, a drive's
 *                     `\Users`, `\Users\<x>`, `\Documents and Settings…`): each holds a person's `.ssh` and keyrings
 *  - keyring / browser-profile: a folder whose last segments begin one of those runs (`~/.local/share`,
 *                     `~/.config`, `~/Library`, `AppData\Local\Google`, `AppData\Roaming\Microsoft`)
 *  - worker-data:     an ancestor of one of the worker's own data folders (`/opt/autohub`, `C:\ProgramData`)
 *
 * The SOURCE root (`root`) itself is checked with `inputSourceRefusal` only: it is never linked, only each
 * `<root>/<input>` under it is. On the device the location's real path is checked too, and a folder that holds a
 * credential, keyring or browser folder (itself or one level down) is refused whatever its name.
 */
export function inputLocationRefusal(path: string, ctx: InputSourceContext): InputSourceRefusal | null {
  const own = inputSourceRefusal(path, ctx);
  if (own !== null) return own;
  const parsed = parse(path, ctx.platform);
  if (parsed === null || parsed === 'malformed') return 'malformed';
  const { segments } = parsed;
  const insensitive = ctx.platform !== 'linux';
  const top = fold(segments[0] ?? '');
  if (ctx.platform === 'windows') {
    if (/^[a-z]:$/.test(parsed.root)) {
      if (segments.length === 1 && top === 'programdata') return 'system';
      if (segments.length <= 2 && (top === 'users' || top === 'documents and settings')) return 'credentials';
    }
  } else {
    if (POSIX_SYSTEM.some((prefix) => strictlyAbove(segments, prefix, insensitive))) return 'system';
    const homes = insensitive ? top === 'users' || top === 'home' : segments[0] === 'home' || segments[0] === 'Users';
    if (homes && segments.length <= 2) return 'credentials';
  }
  if (KEYRINGS.some((run) => holdsRun(segments, run))) return 'keyring';
  if (BROWSER_PROFILES.some((run) => holdsRun(segments, run))) return 'browser-profile';
  for (const dir of ctx.ownDataDirs) {
    const parsedDir = parse(dir, ctx.platform);
    if (parsedDir === null || parsedDir === 'malformed') continue;
    if (parsedDir.root === parsed.root && strictlyAbove(segments, parsedDir.segments, insensitive))
      return 'worker-data';
  }
  return null;
}

/** Whether `path` is refused as a local-input source (`inputSourceRefusal(path, ctx) !== null`). */
export const isForbiddenInputSource = (path: string, ctx: InputSourceContext): boolean =>
  inputSourceRefusal(path, ctx) !== null;
