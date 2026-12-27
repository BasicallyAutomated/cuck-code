import { describe, expect, it } from 'vitest';
import { canaryForms, plainCanaryHook } from './canary.ts';
import { decide, type EgressSettings } from './decide.ts';
import { matchesPattern, parsePolicy } from './policy.ts';
import { REGISTRY_HOSTS } from './registries.ts';

const SETTINGS: EgressSettings = {
  denyHosts: ['hub.example.org'],
  routes: { git: { host: '127.0.0.1', port: 8080 } },
};
const POLICY = parsePolicy({
  allow: ['registry.npmjs.org', '*.pythonhosted.org', 'api.example.com:8443', 'blocked.example.com'],
  block: ['blocked.example.com', 'hub.example.org'],
  routes: ['git'],
  canaries: ['cc-canary-0123456789abcdef'],
});

describe('egress policy', () => {
  it('parses strictly: unknown fields, bare names, IPs, bad ports and short canaries are refused', () => {
    expect(() => parsePolicy({ allow: [], network: 'host' })).toThrow(/unknown field 'network'/);
    expect(() => parsePolicy({ allow: ['localhost'] })).toThrow();
    expect(() => parsePolicy({ allow: [['10', '0', '0', '1'].join('.')] })).toThrow();
    expect(() => parsePolicy({ allow: ['a.example.com:70000'] })).toThrow(/port/);
    expect(() => parsePolicy({ allow: ['git.routes.internal'] })).toThrow(/named route/);
    expect(() => parsePolicy({ canaries: ['short'] })).toThrow(/at least 16/);
    expect(parsePolicy({ allow: ['Registry.NPMJS.org', 'registry.npmjs.org'] }).allow).toEqual(['registry.npmjs.org']);
  });

  it('matches hosts, wildcard subdomains (never the apex) and ports', () => {
    expect(matchesPattern('registry.npmjs.org', 'registry.npmjs.org', 443)).toBe(true);
    expect(matchesPattern('registry.npmjs.org', 'registry.npmjs.org', 22)).toBe(false);
    expect(matchesPattern('*.pythonhosted.org', 'files.pythonhosted.org', 443)).toBe(true);
    expect(matchesPattern('*.pythonhosted.org', 'pythonhosted.org', 443)).toBe(false);
    expect(matchesPattern('*.pythonhosted.org', 'evilpythonhosted.org', 443)).toBe(false);
    expect(matchesPattern('api.example.com:8443', 'api.example.com', 8443)).toBe(true);
    expect(matchesPattern('api.example.com:8443', 'api.example.com', 443)).toBe(false);
  });

  it('every default registry host is a valid pattern, and `registries` adds them all', () => {
    expect(parsePolicy({ allow: [...REGISTRY_HOSTS] }).allow).toHaveLength(REGISTRY_HOSTS.length);
    const withRegistries = parsePolicy({ registries: true, allow: ['api.example.com', 'pypi.org'] }).allow;
    expect(withRegistries).toEqual([...REGISTRY_HOSTS, 'api.example.com']);
    expect(parsePolicy({ registries: false }).allow).toEqual([]);
    expect(() => parsePolicy({ registries: 'yes' })).toThrow(/true or false/);
  });
});

describe('the decision, in its fixed order', () => {
  const verdict = (host: string, port = 443, closed = false, policy = POLICY) =>
    decide(policy, closed, SETTINGS, host, port);

  it('allows a listed host and refuses an unlisted one', () => {
    expect(verdict('registry.npmjs.org')).toEqual({ kind: 'resolve' });
    expect(verdict('example.net')).toEqual({ kind: 'refuse', reason: 'not_allowed' });
  });

  it('a block wins over an allow; the hub is refused whatever the policy says', () => {
    expect(verdict('blocked.example.com')).toEqual({ kind: 'refuse', reason: 'blocked' });
    const allowsHub = parsePolicy({ allow: ['hub.example.org', 'git.hub.example.org'] });
    expect(verdict('hub.example.org', 443, false, allowsHub)).toEqual({ kind: 'refuse', reason: 'hub' });
    expect(verdict('git.hub.example.org', 443, false, allowsHub)).toEqual({ kind: 'refuse', reason: 'hub' });
  });

  it('refuses IP literals, a missing policy and a canary-closed sandbox', () => {
    expect(verdict(['10', '0', '0', '1'].join('.'))).toEqual({ kind: 'refuse', reason: 'ip_literal' });
    expect(verdict('[::1]')).toEqual({ kind: 'refuse', reason: 'ip_literal' });
    expect(decide(null, false, SETTINGS, 'registry.npmjs.org', 443)).toEqual({ kind: 'refuse', reason: 'no_policy' });
    expect(verdict('registry.npmjs.org', 443, true)).toEqual({ kind: 'refuse', reason: 'canary_closed' });
  });

  it('a named route goes to its target only when the policy lists it and the runner configured it', () => {
    expect(verdict('git.routes.internal')).toEqual({
      kind: 'route',
      route: 'git',
      target: { host: '127.0.0.1', port: 8080 },
    });
    expect(verdict('db.routes.internal')).toEqual({ kind: 'refuse', reason: 'route_not_allowed' });
    const noRoutes = parsePolicy({ allow: ['registry.npmjs.org'] });
    expect(verdict('git.routes.internal', 443, false, noRoutes)).toEqual({
      kind: 'refuse',
      reason: 'route_not_allowed',
    });
  });
});

describe('the canary scanner', () => {
  const canary = 'cc-canary-0123456789abcdef';

  it('finds a canary split across chunks, percent-encoded and in base64 at every alignment', () => {
    const scanner = plainCanaryHook.scanner([canary]);
    expect(scanner.feed('token=cc-canary-0123')).toBeNull();
    expect(scanner.feed('456789abcdef&x=1')).toBe(0);
    for (const prefix of ['', 'u', 'us', 'use']) {
      const basic = Buffer.from(`${prefix}:${canary}`).toString('base64');
      expect(plainCanaryHook.scanner([canary]).feed(`Authorization: Basic ${basic}`)).toBe(0);
    }
    expect(plainCanaryHook.scanner(['cc canary with space 01']).feed('q=cc%20canary%20with%20space%2001')).toBe(0);
  });

  it('stays quiet on ordinary traffic and with no canaries', () => {
    expect(plainCanaryHook.scanner([canary]).feed('GET /left-pad HTTP/1.1')).toBeNull();
    expect(plainCanaryHook.scanner([]).feed(canary)).toBeNull();
    expect(canaryForms(canary).length).toBeGreaterThanOrEqual(3);
  });
});

describe('the page-asset hosts (GET and HEAD only, never a tunnel)', () => {
  const ASSETS = parsePolicy({
    allow: ['api.example.com'],
    assets: ['fonts.googleapis.com', 'unpkg.com', 'api.example.com', 'tracker.example.com'],
    block: ['tracker.example.com'],
  });
  const verdict = (host: string, method: string, policy = ASSETS) => decide(policy, false, SETTINGS, host, 443, method);

  it('parses an asset list with the allow list’s grammar, and none by default', () => {
    expect(parsePolicy({}).assets).toEqual([]);
    expect(parsePolicy({ assets: ['Unpkg.com'] }).assets).toEqual(['unpkg.com']);
    expect(() => parsePolicy({ assets: ['localhost'] })).toThrow();
    expect(() => parsePolicy({ assets: [['10', '0', '0', '1'].join('.')] })).toThrow();
  });

  it('a GET or a HEAD reaches an asset host; any other method, and a tunnel, is refused as get_only', () => {
    expect(verdict('fonts.googleapis.com', 'GET')).toEqual({ kind: 'resolve' });
    expect(verdict('unpkg.com', 'head')).toEqual({ kind: 'resolve' });
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'CONNECT'])
      expect(verdict('unpkg.com', method), method).toEqual({ kind: 'refuse', reason: 'get_only' });
    // A caller that names no method is a tunnel (the default): refused.
    expect(decide(ASSETS, false, SETTINGS, 'unpkg.com', 443)).toEqual({ kind: 'refuse', reason: 'get_only' });
  });

  it('the allow list opens a host fully, a block wins over an asset host, and anything else is not allowed', () => {
    expect(verdict('api.example.com', 'POST')).toEqual({ kind: 'resolve' });
    expect(verdict('api.example.com', 'CONNECT')).toEqual({ kind: 'resolve' });
    expect(verdict('tracker.example.com', 'GET')).toEqual({ kind: 'refuse', reason: 'blocked' });
    expect(verdict('example.com', 'GET')).toEqual({ kind: 'refuse', reason: 'not_allowed' });
    expect(verdict('fonts.googleapis.com', 'GET', parsePolicy({}))).toEqual({ kind: 'refuse', reason: 'not_allowed' });
  });
});
