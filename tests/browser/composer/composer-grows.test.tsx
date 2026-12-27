/**
 * A long draft never pushes the composer off the screen (2026-12-11). However long the draft, the text field stops growing at its cap and scrolls inside, and the composer's
 * bottom edge (the text and Send) stays inside the window, at desktop, a short laptop page and phone size.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { resetAutosizeModeForTests } from '../../../packages/ui/src/TextArea/autosize.ts';
import { createChatBrowserEnv, renderApp, until, type ChatBrowserEnv } from '../chat/harness.tsx';

let env: ChatBrowserEnv | undefined;
afterEach(async () => {
  await cleanup();
  vi.restoreAllMocks();
  resetAutosizeModeForTests();
  env?.dispose();
  env = undefined;
});

const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });
const LONG = Array.from(
  { length: 60 },
  (_, i) => `Line ${String(i + 1)} of a long message that keeps wrapping on.`,
).join('\n');

describe('a long draft in the composer', () => {
  const sizes = [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'short laptop', width: 1280, height: 600 },
    { name: 'phone', width: 390, height: 844 },
  ];
  // `script`: the engines without CSS field-sizing (the desktop app's WebKitGTK) grow the field by script.
  const pages = [
    { name: 'new chat', at: { pathname: paths.route('chat'), state: { compose: true } } },
    { name: 'open chat', at: { pathname: paths.route('chat'), state: { compose: true } }, send: 'hello' },
    // A project's chat in the Code tab (as "Long Research" is).
    {
      name: 'project chat',
      at: {
        pathname: paths.route('code'),
        search: `?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID }).toString()}`,
      },
    },
  ];
  const cases = sizes.flatMap((size) =>
    pages.flatMap((page) => [[size, page, 'css'] as const, [size, page, 'script'] as const]),
  );
  for (const [size, page, grow] of cases) {
    it(`stays on screen and scrolls inside (${page.name}, ${size.name}, ${grow})`, { timeout: 60_000 }, async () => {
      resetAutosizeModeForTests();
      if (grow === 'script') {
        const native = CSS.supports.bind(CSS);
        vi.spyOn(CSS, 'supports').mockImplementation((...args: [string, string?]) =>
          args[0] === 'field-sizing' ? false : args.length === 1 ? native(args[0]) : native(args[0], args[1] ?? ''),
        );
      }
      env = createChatBrowserEnv();
      await env.apiHandle.ready;
      await renderApp(env, page.at, size);
      if ('send' in page) {
        // An open chat, as the person gets one: a new chat's first message sent, the chat opens on its reply.
        await until(() => document.querySelector('[data-ui="composer-field"] textarea') !== null, 20_000, 'composer');
        const first = document.querySelector<HTMLTextAreaElement>('[data-ui="composer-field"] textarea');
        if (first === null) throw new Error('no new-chat composer');
        await userEvent.click(first);
        await userEvent.keyboard(`${page.send}{Enter}`);
        await until(
          () => document.querySelector('[data-ui="composer-field"] textarea') !== first,
          20_000,
          'the open chat’s composer',
        );
      }
      // The page settles first (an open chat swaps its composer in once the conversation loads): the same field for
      // ten frames in a row.
      let text: HTMLTextAreaElement | null = null;
      for (let steady = 0, i = 0; steady < 10 && i < 600; i += 1) {
        await nextFrame();
        const now = document.querySelector<HTMLTextAreaElement>('[data-ui="composer-field"] textarea');
        steady = now !== null && now === text ? steady + 1 : 0;
        text = now;
      }
      if (text === null) throw new Error('no composer text');
      text.focus();
      // As typing sets it (React reads the native setter's value on the input event).
      Reflect.set(HTMLTextAreaElement.prototype, 'value', LONG, text);
      text.dispatchEvent(new Event('input', { bubbles: true }));
      for (let i = 0; i < 6; i += 1) await nextFrame();
      const cap = Number.parseFloat(getComputedStyle(text).maxBlockSize);
      const box = text.getBoundingClientRect();
      const field = document.querySelector('[data-ui="composer-field"]')?.getBoundingClientRect();
      expect(Number.isFinite(cap), 'the field has a height cap').toBe(true);
      expect(box.height).toBeLessThanOrEqual(cap + 1);
      expect(text.scrollHeight, 'the rest scrolls inside the field').toBeGreaterThan(text.clientHeight);
      expect(field?.bottom ?? Infinity, 'the composer’s bottom is on screen').toBeLessThanOrEqual(window.innerHeight);
      expect(box.top, 'the text’s top is on screen').toBeGreaterThanOrEqual(0);
    });
  }
});
