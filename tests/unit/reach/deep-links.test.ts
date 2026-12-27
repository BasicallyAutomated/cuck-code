/**
 * The deep-link router (src/app/deep-links): every link the shipped features declare resolves to its page; the
 * three accepted forms (the `/l/` path, an own https origin, the custom scheme) parse alike; and everything else —
 * another origin, protocol-relative and backslash tricks, credentials, encoded slashes and dots, an unknown kind, the
 * wrong number of values, a builder that would leave the app — is refused (the not-found page), never redirected.
 */
import { describe, expect, it } from 'vitest';
import { defineLink, type FeatureLink } from '../../../src/app/features/manifest.ts';
import { featureLinks, LINK_SCHEME, linkContext, shareableLink } from '../../../src/app/deep-links/links.ts';
import { assertLinks, isInAppPath, linkUrl, parseLink, resolveLink } from '../../../src/app/deep-links/router.ts';
import { featureShips } from '../../../src/app/feature-links.ts';
import { paths } from '../../../src/app/route-paths.ts';

const LINKS = featureLinks();
const CONTEXT = { origins: ['https://app.example.com'], scheme: 'some-app' };
const resolve = (input: string, links: readonly FeatureLink[] = LINKS) => resolveLink(input, links, CONTEXT);

describe('the shipped features’ links', () => {
  it('are unique, well formed, and each resolves to an in-app path through all three forms', () => {
    expect(() => {
      assertLinks(LINKS);
    }).not.toThrow();
    // Each tab's kinds while it ships (a removed or hidden tab takes its links with it).
    const KINDS: Readonly<Record<string, readonly string[]>> = {
      chat: ['conversation', 'message'],
      documents: ['document'],
      apps: ['app'],
      files: ['file'],
      projects: ['project', 'task'],
      calendar: ['event'],
    };
    const expected = Object.entries(KINDS).flatMap(([feature, kinds]) => (featureShips(feature) ? kinds : []));
    expect(LINKS.map((link) => link.kind)).toEqual(expect.arrayContaining(expected));
    for (const link of LINKS) {
      const values = link.params.map((_, index) => `id-${String(index + 1)}`);
      const viaPath = resolve(paths.link(link.kind, values));
      expect(viaPath, link.kind).not.toBeNull();
      expect(isInAppPath(viaPath ?? ''), link.kind).toBe(true);
      expect(resolve(linkUrl(link.kind, values, { origin: 'https://app.example.com' }))).toBe(viaPath);
      expect(resolve(linkUrl(link.kind, values, { scheme: 'some-app' }))).toBe(viaPath);
    }
  });

  it('a conversation and a message open the chat at them', () => {
    expect(resolve('/l/conversation/c-1')).toBe(paths.conversation('c-1'));
    expect(resolve('some-app://message/c-1/m-9')).toMatch(new RegExp(`^${paths.conversation('c-1')}\\?`));
  });
});

describe('refused links (the not-found page)', () => {
  it.each([
    ['another origin', 'https://evil.example/l/conversation/c-1'],
    ['plain http on a public origin', 'http://app.example.com/l/conversation/c-1'],
    ['credentials in the URL', 'https://user:pass@app.example.com/l/conversation/c-1'],
    ['protocol-relative', '//evil.example/l/conversation/c-1'],
    ['a backslash', '/l\\conversation\\c-1'],
    ['javascript:', 'javascript:alert(1)'],
    ['another scheme', 'other-app://conversation/c-1'],
    ['an unknown kind', '/l/nope/1'],
    ['too few values', '/l/message/c-1'],
    ['too many values', '/l/conversation/c-1/extra'],
    ['an encoded slash in a value', '/l/conversation/a%2Fb'],
    ['a dot-dot value', '/l/conversation/..'],
    ['an encoded dot-dot', '/l/conversation/%2E%2E'],
    ['an empty segment', '/l/conversation//c-1'],
    ['a malformed escape', '/l/conversation/%E0%A4%A'],
    ['not a link path', '/chat/c-1'],
    ['nothing', ''],
  ])('%s', (_case, input) => {
    expect(resolve(input)).toBeNull();
  });

  it('loopback http is accepted for development only when it is a configured origin', () => {
    const local = { origins: ['http://localhost:5173'], scheme: 'some-app' };
    expect(resolveLink('http://localhost:5173/l/conversation/c-1', LINKS, local)).toBe(paths.conversation('c-1'));
    expect(resolveLink('http://localhost:9999/l/conversation/c-1', LINKS, local)).toBeNull();
  });

  it('a builder that would leave the app is refused', () => {
    const rogue = [defineLink({ kind: 'rogue', params: ['id'], to: (v) => `//evil.example/${v.id}` })];
    expect(resolve('/l/rogue/x', rogue)).toBeNull();
  });

  it('two features declaring one kind is a programming error', () => {
    const twice = [
      defineLink({ kind: 'same', params: ['id'], to: () => '/a' }),
      defineLink({ kind: 'same', params: ['id'], to: () => '/b' }),
    ];
    expect(() => {
      assertLinks(twice);
    }).toThrow(/two features/);
  });
});

describe('sharing a link', () => {
  it('the web app shares its own origin; the desktop app the custom scheme (no web origin configured)', () => {
    expect(shareableLink('conversation', ['c 1'], 'https://app.example.com')).toBe(
      'https://app.example.com/l/conversation/c%201',
    );
    expect(shareableLink('conversation', ['c-1'], null)).toBe(`${LINK_SCHEME}://conversation/c-1`);
    expect(linkContext(null).origins).toEqual([]);
    expect(parseLink(`${LINK_SCHEME}://conversation/c-1`, linkContext(null))).toEqual({
      kind: 'conversation',
      values: ['c-1'],
    });
  });
});
