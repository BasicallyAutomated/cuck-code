/** A `RepoSource` over the tool host (`fs.glob` and `fs.read`): the map is built where the files are, in the sandbox. */
import type { ToolHostPort } from '../ports.ts';
import { repoMapSkip } from './build.ts';
import type { RepoFileEntry, RepoSource } from './types.ts';

const MAX_READ_LINES = 4000;
/** The most paths one listing collects, and the most folders it splits into, whatever the project's size. */
const MAX_LISTED = 50_000;
const MAX_GLOBS = 500;
const GLOB_CHARS = /[*?[\]{}]/;

/**
 * Every file of the project, as the tool host's walk sees it (gitignored files, the repository's excludes and other
 * checkouts left out), minus what no map reads (`node_modules`, build output, and the data folder when one is given:
 * `/init` leaves it out, as it checks what already exists there). One glob answers at
 * most the host's glob cap (2,000), so a folder whose glob comes back cut short is listed and each of its folders
 * globbed on its own: the map then chooses from the whole project (./select.ts), never from the first 2,000 by name.
 */
export function toolHostSource(host: ToolHostPort, options: { readonly dataFolder?: string | null } = {}): RepoSource {
  const skip = repoMapSkip(options.dataFolder ?? null);
  return {
    async list(signal) {
      const out: RepoFileEntry[] = [];
      // Sizes and times are unknown to a glob: a rebuild re-reads, which is what a sandbox-side build does.
      const add = (path: string): void => {
        if (!skip(path)) out.push({ path, size: 0, mtimeMs: 0 });
      };
      const queue: string[] = ['.'];
      let globs = 0;
      while (queue.length > 0 && out.length < MAX_LISTED && globs < MAX_GLOBS) {
        const dir = queue.shift() ?? '.';
        globs += 1;
        // A literal folder in the pattern (not `path`) lets the walk refuse a folder the whole walk would not enter
        // (another checkout, an excluded folder); a name with glob characters can only be the base.
        const input =
          dir === '.'
            ? { pattern: '**/*', includeHidden: true }
            : GLOB_CHARS.test(dir)
              ? { pattern: '**/*', path: dir, includeHidden: true }
              : { pattern: `${dir}/**/*`, includeHidden: true };
        const glob = await host.call({ tool: 'fs.glob', input }, { signal });
        if (!glob.ok) continue;
        if (!glob.output.truncated) {
          for (const path of glob.output.paths) add(path);
          continue;
        }
        const listing = await host.call(
          { tool: 'fs.list', input: { path: dir, includeHidden: true, respectGitignore: true } },
          { signal },
        );
        if (!listing.ok) continue;
        for (const entry of listing.output.entries) {
          if (entry.kind === 'file') add(entry.path);
          else if (entry.kind === 'dir' && !skip(entry.path)) queue.push(entry.path);
        }
      }
      return out;
    },
    async read(path, signal) {
      const result = await host.call({ tool: 'fs.read', input: { path, limit: MAX_READ_LINES } }, { signal });
      return result.ok && !result.output.binary ? result.output.content : null;
    },
  };
}
