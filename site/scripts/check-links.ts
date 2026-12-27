/**
 * check:links: every same-site link and asset in the built site (site/dist) resolves — pages, `#anchors` on
 * them, scripts, styles, images, the icon — and every page has exactly one h1. External links are listed, not
 * fetched (a build must not depend on the network). Exit 1 with one line per broken reference.
 *
 * Usage: pnpm check:links [--dist <dir>]   (after `pnpm site:build`)
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

export interface LinkProblem {
  readonly page: string;
  readonly reference: string;
  readonly problem: string;
}

const REFERENCE = /\s(href|src)="([^"]*)"/g;
const ID = /\sid="([^"]*)"/g;

function htmlFiles(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return htmlFiles(full, base);
    return entry.endsWith('.html') ? [path.relative(base, full)] : [];
  });
}

const decode = (value: string): string =>
  value.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>');

/** The file a site path is served from (`/docs/x/` → docs/x/index.html), or null. */
function fileOf(dist: string, pathname: string): string | null {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
  const candidates = pathname.endsWith('/')
    ? [path.join(relative, 'index.html')]
    : [relative, path.join(relative, 'index.html')];
  for (const candidate of candidates) {
    const full = path.join(dist, candidate);
    if (existsSync(full) && statSync(full).isFile()) return candidate;
  }
  return null;
}

export function checkLinks(dist: string): { readonly problems: LinkProblem[]; readonly external: Set<string> } {
  const pages = htmlFiles(dist);
  const ids = new Map<string, Set<string>>();
  const sources = new Map<string, string>();
  for (const page of pages) {
    const source = readFileSync(path.join(dist, page), 'utf8');
    sources.set(page, source);
    ids.set(page, new Set([...source.matchAll(ID)].map((match) => decode(match[1] ?? ''))));
  }
  const problems: LinkProblem[] = [];
  const external = new Set<string>();
  for (const [page, source] of sources) {
    const h1s = source.match(/<h1[\s>]/g)?.length ?? 0;
    if (h1s !== 1) problems.push({ page, reference: '<h1>', problem: `${String(h1s)} h1 elements (want 1)` });
    for (const match of source.matchAll(REFERENCE)) {
      const reference = decode(match[2] ?? '');
      if (reference === '' || /^(mailto:|data:)/.test(reference)) continue;
      if (/^[a-z][a-z\d+.-]*:/i.test(reference) || reference.startsWith('//')) {
        external.add(reference);
        continue;
      }
      const pageUrl = new URL(`https://site.invalid/${page.replace(/index\.html$/, '')}`);
      const url = new URL(reference, pageUrl);
      const target = fileOf(dist, url.pathname);
      if (target === null) {
        problems.push({ page, reference, problem: 'no such file' });
        continue;
      }
      if (url.hash.length > 1 && target.endsWith('.html')) {
        const id = decodeURIComponent(url.hash.slice(1));
        if (!(ids.get(target)?.has(id) ?? false)) problems.push({ page, reference, problem: `no #${id} on ${target}` });
      }
    }
  }
  return { problems, external };
}

if (import.meta.url === `file://${process.argv[1] ?? ''}`) {
  const { values } = parseArgs({ options: { dist: { type: 'string' } } });
  const dist = path.resolve(values.dist ?? path.join(import.meta.dirname, '..', 'dist'));
  if (!existsSync(dist)) {
    console.error(`check:links: ${dist} does not exist; run pnpm site:build first`);
    process.exit(1);
  }
  const { problems, external } = checkLinks(dist);
  for (const problem of problems) console.error(`  ${problem.page}: ${problem.reference} → ${problem.problem}`);
  console.log(
    `check:links: ${String(htmlFiles(dist).length)} pages, ${String(problems.length)} broken, ${String(external.size)} external links (not fetched)`,
  );
  process.exit(problems.length === 0 ? 0 : 1);
}
