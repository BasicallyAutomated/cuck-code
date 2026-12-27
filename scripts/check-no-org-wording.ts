/**
 * check-no-org-wording (L.11 remains, cc374): the local app is one person, so the mock data and the copy strings the
 * strip pass reworded must not name an organisation again. Two parts:
 *  1. string literals with a space in the listed mock files (identifiers such as 'organization' pool levels are not prose);
 *  2. the listed copy keys in en/es/pt.
 * A listed file of a feature this tree does not ship (`pnpm feature:remove` took it along) is skipped.
 *
 * Usage: node scripts/check-no-org-wording.ts   (exit 1 and one line per finding)
 */
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { FEATURES } from '../config/features.ts';
import { REPO_ROOT } from './lib/paths.ts';

/**
 * A listed file that exists only while a feature ships (`pnpm feature:remove <id>` takes its copy module or its mock
 * along): the feature's id. Such a file is skipped in a tree without that feature; any other missing file is a finding.
 */
interface Listed {
  readonly path: string;
  readonly feature?: string;
}

export const MOCK_FILES: readonly Listed[] = [
  { name: 'approvals', feature: 'approvals' },
  { name: 'mcp-servers' },
  { name: 'governance' },
  { name: 'storage-limits' },
  { name: 'workflows' },
  { name: 'mcp' },
  { name: 'previews' },
].map(({ name, ...rest }) => ({ path: `src/mocks/${name}.mock.ts`, ...rest }));

/** Copy keys (line prefix) per catalog file, in every locale. */
export const COPY_KEYS: readonly { readonly file: string; readonly key: string; readonly feature?: string }[] = [
  { file: 'code', key: 'scopeOrg', feature: 'code' },
  { file: 'code', key: 'askAdmin', feature: 'code' },
  { file: 'moderation', key: 'banDescription' },
  { file: 'lab', key: 'description: ', feature: 'lab' },
];

const ORG = /organi[sz]ation|organi[sz]ação|organisation|\borgs?\b/i;
const LITERAL = /(['"`])((?:\\.|(?!\1).)*? (?:\\.|(?!\1).)*?)\1/g;

export function findingsIn(source: string, label: string): string[] {
  const out: string[] = [];
  source.split('\n').forEach((line, i) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    for (const m of line.matchAll(LITERAL))
      if (ORG.test(m[2] ?? '')) out.push(`${label}:${String(i + 1)}: ${(m[2] ?? '').slice(0, 80)}`);
  });
  return out;
}

const onDisk = (p: string): boolean => existsSync(`${REPO_ROOT}/${p}`);

export function check(
  read: (p: string) => string = (p) => readFileSync(`${REPO_ROOT}/${p}`, 'utf8'),
  exists: (p: string) => boolean = onDisk,
  shipped: readonly string[] = FEATURES,
): string[] {
  const out: string[] = [];
  const present = ({ path, feature }: Listed): boolean => {
    if (exists(path)) return true;
    if (feature === undefined || shipped.includes(feature)) out.push(`${path}: listed but missing`);
    return false;
  };
  for (const f of MOCK_FILES) if (present(f)) out.push(...findingsIn(read(f.path), f.path));
  for (const loc of ['en', 'es', 'pt']) {
    for (const { file, key, feature } of COPY_KEYS) {
      const path = `src/copy/${loc}/${file}.ts`;
      if (!present(feature === undefined ? { path } : { path, feature })) continue;
      read(path)
        .split('\n')
        .forEach((line, i) => {
          if (line.trim().startsWith(key) && ORG.test(line))
            out.push(`${path}:${String(i + 1)}: ${line.trim().slice(0, 80)}`);
        });
    }
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const found = check();
  for (const f of found) console.log(f);
  process.exit(found.length > 0 ? 1 : 0);
}
