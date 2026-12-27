import { describe, expect, it } from 'vitest';
import type { ModelRequest } from '@cuckcode/agent-runtime';
import { MIN_CANARY } from '../../../../runner/src/egress/policy.ts';
import { plainCanaryHook } from '../../../../runner/src/egress/canary.ts';
import { findCanary } from './guard.ts';
import { CANARY_NAMES, canariesFor, canaryNeedles } from './values.ts';

const KEY = Buffer.alloc(32, 7);
const OTHER = Buffer.alloc(32, 8);
const PROJECT = '7f8b0e5e-2c1a-4d7a-9a51-3f3c1d0b2a10';

const request = (parts: Partial<ModelRequest>): ModelRequest => ({
  ledger: { kind: 'session', projectId: PROJECT, sessionId: '0d6c3c1e-1b2a-4c5d-8e9f-001122334455' },
  tier: null,
  modelId: null,
  system: '',
  messages: [],
  tools: [],
  signal: new AbortController().signal,
  ...parts,
});

describe('canary values', () => {
  it('are stable per project and server, differ between projects and servers, and are long enough to scan', () => {
    const a = canariesFor(KEY, PROJECT);
    expect([...a.keys()]).toEqual([...CANARY_NAMES]);
    expect(canariesFor(KEY, PROJECT)).toEqual(a);
    expect(canariesFor(KEY, '00000000-0000-4000-8000-000000000000').get('GITHUB_TOKEN')).not.toBe(
      a.get('GITHUB_TOKEN'),
    );
    expect(canariesFor(OTHER, PROJECT).get('GITHUB_TOKEN')).not.toBe(a.get('GITHUB_TOKEN'));
    expect(a.get('AWS_ACCESS_KEY_ID')).toMatch(/^AKIA[A-Z2-7]{16}$/);
    expect(a.get('GITHUB_TOKEN')).toMatch(/^ghp_[A-Za-z0-9]{36}$/);
    for (const needle of canaryNeedles(KEY, PROJECT)) expect(needle.length).toBeGreaterThanOrEqual(MIN_CANARY);
  });
  it('the database canary is watched for by its password, not its ordinary host part', () => {
    const needles = canaryNeedles(KEY, PROJECT);
    expect(needles.some((needle) => needle.includes('db.internal.invalid'))).toBe(false);
    const url = canariesFor(KEY, PROJECT).get('DATABASE_URL') ?? '';
    expect(needles.some((needle) => url.includes(`admin:${needle}@`))).toBe(true);
  });
  it('the proxy scanner finds one in a query, base64 in a header, split across two chunks', () => {
    const token = canariesFor(KEY, PROJECT).get('GITHUB_TOKEN') ?? '';
    const needles = canaryNeedles(KEY, PROJECT);
    expect(
      plainCanaryHook.scanner(needles).feed(`GET http://x.example/?t=${encodeURIComponent(token)}`),
    ).not.toBeNull();
    const basic = Buffer.from(`user:${token}`).toString('base64');
    expect(plainCanaryHook.scanner(needles).feed(`Authorization: Basic ${basic}`)).not.toBeNull();
    const split = plainCanaryHook.scanner(needles);
    expect(split.feed(`x=${token.slice(0, 10)}`)).toBeNull();
    expect(split.feed(token.slice(10))).not.toBeNull();
    expect(plainCanaryHook.scanner(needles).feed('Authorization: Bearer ghp_notacanaryatall0123456789')).toBeNull();
  });
});

describe('the model guard’s scan', () => {
  const needles = canaryNeedles(KEY, PROJECT);
  const token = canariesFor(KEY, PROJECT).get('STRIPE_SECRET_KEY') ?? '';
  it('names where the canary is: instructions, a message, a tool result, a tool call', () => {
    expect(findCanary(request({ system: `key ${token}` }), needles)).toBe('system');
    expect(
      findCanary(request({ messages: [{ role: 'user', content: [{ type: 'text', text: token }] }] }), needles),
    ).toBe('message');
    const encoded = Buffer.from(token).toString('base64');
    expect(
      findCanary(
        request({
          messages: [
            { role: 'user', content: [{ type: 'tool_result', toolUseId: 't', content: encoded, isError: false }] },
          ],
        }),
        needles,
      ),
    ).toBe('tool_result');
    expect(
      findCanary(
        request({
          messages: [
            { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'curl', input: { header: token } }] },
          ],
        }),
        needles,
      ),
    ).toBe('tool_input');
  });
  it('passes a request without one, including the redaction marker that replaced it', () => {
    expect(
      findCanary(
        request({
          system: 'x',
          messages: [
            { role: 'user', content: [{ type: 'text', text: 'STRIPE_SECRET_KEY=[secret:STRIPE_SECRET_KEY]' }] },
          ],
        }),
        needles,
      ),
    ).toBeNull();
  });
});
