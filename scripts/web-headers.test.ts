import { describe, expect, it } from 'vitest';
import { webSecurityHeaders } from '../config/csp.ts';
import { CACHE_IMMUTABLE, CACHE_REVALIDATE, webCacheControl } from '../config/web-cache.ts';
import { formatHeaders } from './web-headers.ts';

/** The lines of one nginx `location <path> {…}` block. */
function nginxBlock(out: string, location: string): string[] {
  const start = out.indexOf(`location ${location} {`);
  expect(start, location).toBeGreaterThanOrEqual(0);
  return out.slice(start, out.indexOf('}', start)).split('\n');
}

describe('web-headers', () => {
  it('prints both nginx locations, each with its Cache-Control and every security header from config/csp.ts', () => {
    const out = formatHeaders('nginx');
    const assets = nginxBlock(out, '/assets/');
    const fallback = nginxBlock(out, '/');
    expect(assets).toContain('    try_files $uri =404;');
    expect(assets).toContain(`    add_header Cache-Control "${CACHE_IMMUTABLE}" always;`);
    expect(fallback).toContain('    try_files $uri /index.html;');
    expect(fallback).toContain(`    add_header Cache-Control "${CACHE_REVALIDATE}" always;`);
    // A location with an add_header of its own inherits none from the server level: each carries the whole set.
    for (const block of [assets, fallback]) {
      for (const [name, value] of Object.entries(webSecurityHeaders())) {
        expect(block).toContain(`    add_header ${name} "${value}" always;`);
      }
    }
    expect(out).toContain("frame-ancestors 'none'");
  });

  it('prints the _headers format the web build emits: security everywhere, Cache-Control per non-overlapping path', () => {
    const out = formatHeaders('headers');
    expect(out.startsWith('/*\n')).toBe(true);
    expect(out).toContain(`  Content-Security-Policy: ${webSecurityHeaders()['Content-Security-Policy'] ?? ''}`);
    expect(out).toContain(`/assets/*\n  Cache-Control: ${CACHE_IMMUTABLE}\n`);
    expect(out).toContain(`/index.html\n  Cache-Control: ${CACHE_REVALIDATE}\n`);
    expect(out).toContain(`/manifest.webmanifest\n  Cache-Control: ${CACHE_REVALIDATE}\n`);
    // Hosts join a header's values across matching rules: the catch-all must not set Cache-Control too.
    const catchAll = out.slice(0, out.indexOf('/assets/*'));
    expect(catchAll).not.toContain('Cache-Control');
  });

  it('webCacheControl: hashed assets are immutable, every other path revalidates', () => {
    expect(webCacheControl('/assets/index-abc123.js')).toBe(CACHE_IMMUTABLE);
    expect(webCacheControl('/assets/theme-boot-abc123.js')).toBe(CACHE_IMMUTABLE);
    for (const path of ['/', '/index.html', '/chat', '/manifest.webmanifest', '/sw.js', '/brand/icon-32.png']) {
      expect(webCacheControl(path), path).toBe(CACHE_REVALIDATE);
    }
  });
});
