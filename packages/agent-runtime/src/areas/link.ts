/**
 * Which project, and which folder of it, a working folder is (2026-11-21: a monorepo stays ONE project, its
 * sub-projects are areas, and a worktree is the same project as its main checkout). ONE resolver, used by the CLI
 * (`cuck`, `cuck claude`, the SessionStart hook, `cuck mcp`) and the server (Claude Code transcripts), so a folder
 * resolves the same way everywhere. Pure: the caller reads the links and asks git.
 *
 * In order, the first that answers wins:
 *
 *  1. EXACT: a link on this very folder. A promoted area (`plugins/tabletop` linked to its own project in place) wins
 *     here over the repo root's link above it.
 *  2. ANCESTOR: the nearest linked folder above, the rest of the path becoming the focus (`plugins/tabletop/src`
 *     under a linked repo root → that project, focus `plugins/tabletop/src`). Only inside ONE git checkout: the link
 *     and the folder must both be in the folder's own checkout (a worktree's main checkout counts, through 3). A link
 *     above that checkout does not count (a checkout nested inside a linked folder, a worktree under
 *     `.claude/worktrees/`, is another tree), and outside git only an exact link answers: a linked home folder must
 *     never make every unlinked folder under it that project, with its tools rooted at the home folder (review fix
 *     2026-11-21). The person's home folder and a filesystem root are never an ancestor link at all.
 *  3. WORKTREE: the folder's place in the MAIN checkout of its repository (`git rev-parse --git-common-dir`), resolved
 *     by 1 and 2 there, so `git worktree add` trees reach their main repo's project and the same focus.
 *
 * Null means no project: the caller then OFFERS to create one (it never creates one silently).
 */

/** A folder linked to a project on this machine: an absolute path, as `realpath` gives it. */
export interface FolderLink {
  readonly folder: string;
  readonly projectId: string;
}

/** Where git says a folder is: its checkout's top folder and, for a linked worktree, the main checkout's. */
export interface GitCheckout {
  /** `git rev-parse --show-toplevel`. */
  readonly toplevel: string;
  /** The main working tree (the folder holding `--git-common-dir`), or null when it is this checkout or bare. */
  readonly mainCheckout: string | null;
}

export type FolderLinkMatch = 'exact' | 'ancestor' | 'worktree';

export interface FolderResolution {
  readonly projectId: string;
  /** The linked folder that answered (in the main checkout when `via` is `worktree`). */
  readonly linkFolder: string;
  /**
   * The project's folder in THIS checkout: `linkFolder` itself, or for a worktree the folder at the same place in the
   * worktree. The tool host's root.
   */
  readonly root: string;
  readonly via: FolderLinkMatch;
  /** The folder relative to the project's root (POSIX, root-relative), or null for the root itself. */
  readonly focusPath: string | null;
}

/** `a` with `/` separators and no trailing slash (a Windows path keeps its drive; the root keeps its slash). */
function clean(folder: string): string {
  const slashed = folder.replace(/\\/g, '/');
  return slashed.length > 1 ? slashed.replace(/\/+$/, '') : slashed;
}

/** True when `child` is `parent` or a folder under it, segment by segment. */
export function isInsideFolder(child: string, parent: string): boolean {
  const c = clean(child);
  const p = clean(parent);
  return c === p || c.startsWith(p.endsWith('/') ? p : `${p}/`);
}

/** `child` relative to `parent` (which holds it), POSIX; null when they are the same folder. */
function relativeTo(child: string, parent: string): string | null {
  const c = clean(child);
  const p = clean(parent);
  if (c === p) return null;
  return c.slice(p.endsWith('/') ? p.length : p.length + 1);
}

const join = (base: string, rel: string | null): string => (rel === null ? clean(base) : `${clean(base)}/${rel}`);

/** A filesystem root (`/`, `C:/`): never a folder others resolve under. */
const isFilesystemRoot = (folder: string): boolean => /^(\/|[A-Za-z]:\/?)$/.test(clean(folder));

/**
 * The exact link on `folder`, else the nearest one above it inside `boundary` (the folder's git checkout; null
 * outside git: an exact link only). `home` and a filesystem root never answer as an ancestor.
 */
function nearest(
  links: readonly FolderLink[],
  folder: string,
  boundary: string | null,
  home: string | null,
): { readonly link: FolderLink; readonly exact: boolean } | null {
  let best: FolderLink | null = null;
  for (const link of links) {
    if (!isInsideFolder(folder, link.folder)) continue;
    const exact = clean(link.folder) === clean(folder);
    if (!exact) {
      if (boundary === null || !isInsideFolder(link.folder, boundary)) continue;
      if (isFilesystemRoot(link.folder) || (home !== null && clean(link.folder) === clean(home))) continue;
    }
    if (best === null || clean(link.folder).length > clean(best.folder).length) best = link;
  }
  if (best === null) return null;
  return { link: best, exact: clean(best.folder) === clean(folder) };
}

export interface ResolveFolderOptions {
  /** The person's home folder (real): never an ancestor link. */
  readonly home?: string | null;
  /** Tests' negative control only. `exact-only`: the old rule (an exact link or nothing). Never set by the app. */
  readonly mutant?: 'exact-only';
}

/** The project and focus of `folder` (absolute, real), or null (see the header). */
export function resolveFolderLink(
  links: readonly FolderLink[],
  folder: string,
  git: GitCheckout | null,
  options: ResolveFolderOptions = {},
): FolderResolution | null {
  const here = clean(folder);
  if (options.mutant === 'exact-only') {
    const link = links.find((candidate) => clean(candidate.folder) === here);
    return link === undefined
      ? null
      : { projectId: link.projectId, linkFolder: here, root: here, via: 'exact', focusPath: null };
  }
  const home = options.home ?? null;
  const top = git === null ? null : clean(git.toplevel);
  const direct = nearest(links, here, top, home);
  if (direct !== null) {
    const linkFolder = clean(direct.link.folder);
    return {
      projectId: direct.link.projectId,
      linkFolder,
      root: linkFolder,
      via: direct.exact ? 'exact' : 'ancestor',
      focusPath: relativeTo(here, linkFolder),
    };
  }
  if (git === null || top === null || git.mainCheckout === null) return null;
  const main = clean(git.mainCheckout);
  if (main === top || !isInsideFolder(here, top)) return null;
  const mapped = join(main, relativeTo(here, top));
  const there = nearest(links, mapped, main, home);
  if (there === null) return null;
  const linkFolder = clean(there.link.folder);
  const inMain = relativeTo(linkFolder, main);
  // A link above the main checkout (a parent folder) is refused by `nearest`'s boundary; inside it, the same place
  // in this worktree is the root.
  return {
    projectId: there.link.projectId,
    linkFolder,
    root: join(top, inMain),
    via: 'worktree',
    focusPath: relativeTo(mapped, linkFolder),
  };
}
