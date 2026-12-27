/**
 * "Open page" did nothing (2026-11-26): the hub answers a publish with a PATH, and the app opens only whole http(s)
 * addresses. ./page-url.ts puts the linked hub's address in front; the link-opener rule is the judge.
 */
import { describe, expect, it } from 'vitest';
import { toAllowedExternalUrl } from '../../../../packages/ui/src/lib/external-url.ts';
import { pageUrlOnHub } from './page-url.ts';

const PATH = '/api/plugins/cuck/p/a4148f31-050c-4e79-a689-d400ec892cc7';

describe('pageUrlOnHub', () => {
  it('negative control: the bare path is refused by the link opener', () => {
    expect(toAllowedExternalUrl(PATH)).toBeNull();
  });

  it('joins a path onto the hub, which the link opener then accepts', () => {
    const url = pageUrlOnHub(PATH, 'https://hub.example');
    expect(url).toBe(`https://hub.example${PATH}`);
    expect(toAllowedExternalUrl(url ?? '')).toBe(`https://hub.example${PATH}`);
    expect(pageUrlOnHub(PATH, 'https://hub.example/')).toBe(`https://hub.example${PATH}`);
  });

  it('leaves a whole address, a missing one and an unknown hub as they are', () => {
    expect(pageUrlOnHub('https://other.example/p/1', 'https://hub.example')).toBe('https://other.example/p/1');
    expect(pageUrlOnHub(null, 'https://hub.example')).toBeNull();
    expect(pageUrlOnHub(PATH, null)).toBe(PATH);
  });
});
