/**
 * Prints the web build's response headers — the security set (CSP, frame-ancestors, nosniff, Referrer-Policy,
 * Permissions-Policy, COOP) from config/csp.ts and the caching rules from config/web-cache.ts, the single sources —
 * in a host's config format, so deployment configs never hand-copy (and drift from) either.
 *
 * Usage: node scripts/web-headers.ts [--nginx | --headers]   (default: --nginx)
 *   --nginx    the two `location` blocks of an nginx `server` (assets, then the SPA fallback), each with its
 *              Cache-Control and EVERY security header: nginx inherits `add_header` from the server level only
 *              into a location that sets none of its own, so each block must carry the whole set
 *   --headers  the Netlify/Cloudflare Pages `_headers` format (also emitted into dist/web by `pnpm build:web`)
 */
import { pathToFileURL } from 'node:url';
import { webSecurityHeaders } from '../config/csp.ts';
import {
  CACHE_IMMUTABLE,
  CACHE_REVALIDATE,
  CONTENT_TYPES,
  HASHED_ASSET_PREFIX,
  REVALIDATED_PATHS,
} from '../config/web-cache.ts';

const nginxHeader = (name: string, value: string): string =>
  `    add_header ${name} "${value.replaceAll('"', '\\"')}" always;`;

export function formatHeaders(
  format: 'nginx' | 'headers',
  headers: Record<string, string> = webSecurityHeaders(),
): string {
  const entries = Object.entries(headers);
  if (format === 'headers') {
    // Static hosts join the values of a header set by several matching rules, so Cache-Control is set by rules that
    // never overlap: the security set applies everywhere, Cache-Control per path.
    const security = `/*\n${entries.map(([name, value]) => `  ${name}: ${value}`).join('\n')}\n`;
    const assets = `${HASHED_ASSET_PREFIX}*\n  Cache-Control: ${CACHE_IMMUTABLE}\n`;
    const fixed = REVALIDATED_PATHS.map((pattern) => `${pattern}\n  Cache-Control: ${CACHE_REVALIDATE}\n`).join('');
    const typed = Object.entries(CONTENT_TYPES)
      .map(([file, type]) => `${file}\n  Content-Type: ${type}\n`)
      .join('');
    return `${security}${assets}${fixed}${typed}`;
  }
  const block = (location: string, tryFiles: string, cacheControl: string, type?: string): string =>
    [
      `location ${location} {`,
      ...(type === undefined ? [] : [`    default_type ${type};`]),
      `    try_files ${tryFiles};`,
      nginxHeader('Cache-Control', cacheControl),
      ...entries.map(([name, value]) => nginxHeader(name, value)),
      '}',
    ].join('\n');
  return `${[
    // Hashed assets: a missing one stays a real 404 (never index.html served as JavaScript).
    block(HASHED_ASSET_PREFIX, '$uri =404', CACHE_IMMUTABLE),
    // Everything else: the file if it exists, else index.html (the SPA fallback); revalidated on every use.
    block('/', '$uri /index.html', CACHE_REVALIDATE),
    // Extensionless files with a fixed type (a missing one is a 404, never index.html).
    ...Object.entries(CONTENT_TYPES).map(([file, type]) => block(`= ${file}`, '$uri =404', CACHE_REVALIDATE, type)),
  ].join('\n')}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.stdout.write(formatHeaders(process.argv.includes('--headers') ? 'headers' : 'nginx'));
}
