/**
 * Which files the repo map holds when the project has more than it can read (each build reads every file it lists).
 * Path order is no choice: on 2026-12-02 the Cuck Code map's 2,000 slots filled with `docs/` and `packages/`, and
 * `server/` and `src/` (4,000 of its 8,830 tracked files) were never in it. Instead every folder gets a fair share, at
 * every level: the folders under one parent (and its loose files, as one more share) split that parent's share
 * equally, and what a small folder does not use goes to the others.
 */

/** How many files a map reads at most. */
export const MAX_MAP_FILES = 2_000;

interface Item {
  readonly path: string;
  /** The path below the folder being shared out. */
  readonly rest: string;
}

/** Up to `cap` of `paths`, every folder represented as fairly as the cap allows; path order within a folder's files. */
export function fairSample(paths: readonly string[], cap: number): string[] {
  if (paths.length <= cap) return [...paths];
  return share(
    paths.map((path) => ({ path, rest: path })),
    Math.max(0, cap),
  ).map((item) => item.path);
}

function share(items: readonly Item[], cap: number): Item[] {
  if (items.length <= cap) return [...items];
  if (cap === 0) return [];
  // `''` holds the folder's own files; every other key is a sub-folder.
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const slash = item.rest.indexOf('/');
    const key = slash < 0 ? '' : item.rest.slice(0, slash);
    const next = { path: item.path, rest: slash < 0 ? item.rest : item.rest.slice(slash + 1) };
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [next]);
    else group.push(next);
  }
  // Smallest first, so what a small group leaves over is shared among the bigger ones.
  const ordered = [...groups].sort(([a, x], [b, y]) => x.length - y.length || (a < b ? -1 : a > b ? 1 : 0));
  let left = cap;
  const out: Item[] = [];
  ordered.forEach(([key, members], index) => {
    const give = Math.min(members.length, Math.ceil(left / (ordered.length - index)));
    left -= give;
    const taken =
      key === ''
        ? [...members].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).slice(0, give)
        : share(members, give);
    out.push(...taken);
  });
  return out;
}
