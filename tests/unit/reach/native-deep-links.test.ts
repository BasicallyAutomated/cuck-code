/** The desktop app's deep links on the page side: the links that started the app first, then each later one, once. */
import { describe, expect, it, vi } from 'vitest';
import { createNativeDeepLinks, DEEP_LINK_EVENT, DEEP_LINKS_GLOBAL } from '../../../src/platform/tauri/deep-links.ts';

describe('native deep links', () => {
  it('hands each URL once, in order, and stops on unsubscribe', () => {
    const links: unknown[] = ['some-app://conversation/c-1'];
    const win = Object.assign(new EventTarget(), { [DEEP_LINKS_GLOBAL]: links });
    const seen = vi.fn();
    const stop = createNativeDeepLinks(win).subscribe(seen);
    expect(seen).toHaveBeenCalledWith('some-app://conversation/c-1');
    links.push('some-app://document/d-1', 42);
    win.dispatchEvent(new Event(DEEP_LINK_EVENT));
    expect(seen.mock.calls.map(([url]: readonly unknown[]) => url)).toEqual([
      'some-app://conversation/c-1',
      'some-app://document/d-1',
    ]);
    stop();
    links.push('some-app://app/a-1');
    win.dispatchEvent(new Event(DEEP_LINK_EVENT));
    expect(seen).toHaveBeenCalledTimes(2);
  });
});
