/**
 * Chat on the native webview through the real UI, the real api.worker → markdown.worker pipeline and the
 * production CSP: send → stream → stop, New chat, regenerate — and, with real input (Linux; macOS opt-in), copy
 * code read back from the clipboard, keyboard activation, the focus table and the Tab order.
 *
 * Chat ships: a chat route without a composer fails the suite (no skip). Selectors follow the architecture's
 * semantics (APG feed, the UI library's `data-ui` stamps); labels come from the copy catalog, never retyped.
 *
 * Input: the embedded WebDriver synthesizes events in JavaScript (tests/native/app.ts). Clicks followed by a
 * focus check go through `clickLikePointer`; Tab order and keyboard activation need trusted events and live
 * in the real-input suite below (XTest on Linux, Quartz events on macOS with NATIVE_QUARTZ; skipped with a reason
 * elsewhere). On macOS its Tab-order case is the native check of the `tabIndex` decision (docs/compat.md).
 */
import { execFileSync } from 'node:child_process';
import { $, $$, browser, expect } from '@wdio/globals';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { paths } from '../../../src/app/route-paths.ts';
import { en } from '../../../src/copy/en/index.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { endpoint } from '../../harness/scenario.ts';
import { activeElement, buttonNamed, clickLikePointer, cspViolationCount, currentPath, openRoute } from '../app.ts';
import { pointAtApp, realClick, realInputUnavailable, realKey } from '../real-input.ts';

const COMPOSER = 'textarea';
const FEED = '[role="feed"]';
const ARTICLES = '[role="feed"] > article';
/**
 * The single send/stop control: its label, mode and shortcut switch, its identity does not. Not
 * `button[aria-keyshortcuts]`: other buttons carry shortcuts too (New chat comes first in the document).
 */
const COMPOSER_ACTION = '[data-ui="composer-action"]';
const CODE_BLOCK = '[data-message-content] [data-ui="code-block"]';
const READY_TIMEOUT_MS = 10_000;
const STREAM_TIMEOUT_MS = 60_000;
/**
 * A chat whose last message is a reply and whose messages include a code block. The mock serves its fixture chats as
 * imported sessions (one chat, step 17): the route redirects to the session, the one chat's surface.
 */
const WELCOME = { conversationId: MOCK_CONVERSATION_IDS.welcome } as const;

/** The composer action's mode and name: Send, or Stop while a reply runs (the same element: it keeps focus). */
async function expectAction(mode: 'send' | 'stop'): Promise<void> {
  expect(await $(COMPOSER_ACTION).getAttribute('data-mode')).toBe(mode);
  expect(await $(COMPOSER_ACTION).getAttribute('aria-label')).toBe(
    mode === 'stop' ? en.ui.chat.sendSlot.stop : en.ui.chat.sendSlot.send,
  );
}

/** Test input typed into the composer (data, not UI copy). */
const PROMPT = 'Native end-to-end check: please reply.';

/** `activeElement()` of the composer action showing `label`. */
const onAction = (label: string): string => `button[${label}|composer-action]`;

async function articleCount(): Promise<number> {
  return $$(ARTICLES).length;
}

async function feedBusy(): Promise<boolean> {
  return (await $(FEED).getAttribute('aria-busy')) === 'true';
}

async function waitForComposer(): Promise<void> {
  await $(COMPOSER).waitForDisplayed({
    timeout: READY_TIMEOUT_MS,
    timeoutMsg: 'the chat route renders no composer',
  });
}

/** The conversation's newest message is on screen (the timeline reveals itself once settled). */
async function waitForTimeline(): Promise<void> {
  await browser.waitUntil(
    async () => {
      const articles = await $$(ARTICLES).getElements();
      const last = articles[articles.length - 1];
      return last !== undefined && (await last.isDisplayed());
    },
    { timeout: 30_000, timeoutMsg: 'the timeline never showed' },
  );
}

/** One reply streams: the feed turns busy, then settles. */
async function waitForStream(what: string): Promise<void> {
  await browser.waitUntil(feedBusy, { timeout: STREAM_TIMEOUT_MS, timeoutMsg: `${what}: streaming never started` });
  await browser.waitUntil(async () => !(await feedBusy()), {
    timeout: STREAM_TIMEOUT_MS,
    timeoutMsg: `${what}: the reply never finished streaming`,
  });
}

/** Expando set on the composer action's DOM node: `composerActionIsMarked` tells whether it is still that node. */
const SAME_NODE_KEY = '__nativeE2eComposerAction';

/**
 * Marks the composer action's node. Identity is checked by querying again, never through a held element
 * reference: on Windows the embedded WebDriver reads a stale reference as null instead of raising "stale element
 * reference" (WebView2 returns null for a script that throws), so WebdriverIO's re-fetch never happens — and on
 * the engines that do raise it, the re-fetch would silently hide a replaced node.
 */
async function markComposerAction(): Promise<void> {
  await browser.execute(
    (selector: string, key: string) => {
      const node = document.querySelector(selector);
      if (node !== null) Reflect.set(node, key, true);
    },
    COMPOSER_ACTION,
    SAME_NODE_KEY,
  );
}

async function composerActionIsMarked(): Promise<boolean> {
  return browser.execute(
    (selector: string, key: string) => {
      const node = document.querySelector(selector);
      return node !== null && Reflect.get(node, key) === true;
    },
    COMPOSER_ACTION,
    SAME_NODE_KEY,
  );
}

async function send(text: string): Promise<void> {
  const composer = $(COMPOSER);
  await composer.click();
  await composer.setValue(text);
  // Untrusted, but the composer's own key handler is what sends: no default action is involved.
  await browser.keys('Enter');
}

/** The newest message: its key, its position in the whole conversation and its rendered text. */
async function lastMessage(): Promise<{ key: string | null; setSize: string | null; text: string }> {
  return browser.execute((selector: string) => {
    const articles = document.querySelectorAll(selector);
    const last = articles[articles.length - 1];
    return {
      key: last?.getAttribute('data-key') ?? null,
      setSize: last?.getAttribute('aria-setsize') ?? null,
      text: (last?.querySelector('[data-message-content]')?.textContent ?? '').trim(),
    };
  }, ARTICLES);
}

/** The first code block's copy button and the text it should copy. */
async function firstCodeBlock(): Promise<{ copy: WebdriverIO.Element; code: string }> {
  const block = $(CODE_BLOCK);
  await block.waitForDisplayed({ timeout: READY_TIMEOUT_MS, timeoutMsg: 'no code block in the conversation' });
  const code = await browser.execute(
    (selector: string) => (document.querySelector(`${selector} pre`)?.textContent ?? '').replace(/\n$/, ''),
    CODE_BLOCK,
  );
  return { copy: await block.$('button').getElement(), code };
}

/**
 * What the copy put on the system clipboard. Linux: the webview reads it back (tauri://localhost is a secure
 * context; the clipboard is the app's own X selection). macOS: WKWebView answers a `readText()` without a user
 * gesture with its "Paste" callout and waits for a click, so the suite, on the same machine, reads the general
 * pasteboard itself.
 */
async function readClipboard(): Promise<string> {
  if (process.platform === 'darwin') return execFileSync('pbpaste', { encoding: 'utf8', timeout: 10_000 });
  return browser.execute(() =>
    navigator.clipboard.readText().then(
      (text) => text,
      (error: unknown) => `clipboard read failed: ${String(error)}`,
    ),
  );
}

/** The newest message of the feed (its actions are always shown). */
const LAST_ARTICLE = '[role="feed"] > article:last-of-type';

describe('native chat: send, stream, stop, new chat, regenerate', () => {
  before(async () => {
    await openRoute('chat');
    await waitForComposer();
  });

  it('sends a message and streams the reply to completion', async () => {
    const before = await articleCount();
    await send(PROMPT);
    // The user's message and the assistant's reply both join the feed.
    await browser.waitUntil(async () => (await articleCount()) >= before + 2, {
      timeout: STREAM_TIMEOUT_MS,
      timeoutMsg: 'no assistant reply appeared in the feed',
    });
    await browser.waitUntil(async () => !(await feedBusy()), {
      timeout: STREAM_TIMEOUT_MS,
      timeoutMsg: 'the reply never finished streaming',
    });
    expect((await lastMessage()).text.length).toBeGreaterThan(0);
    // Focus table: after Send, focus is in the composer or on its action — never <body>.
    expect(await activeElement()).not.toBe('body');
  });

  it('stops a streaming reply with the same control, which keeps focus', async () => {
    // An existing chat: the first message of a new chat moves to the chat's own route, whose composer is a new one.
    // Here the composer stays, so its action must too. The reply is a session's (the agent's turn).
    await openRoute(WELCOME, endpoint('sendCodeMessage', 'slow'));
    await waitForTimeline();
    await waitForComposer();
    // The feed is virtualized: aria-setsize, not the rendered articles, counts the conversation.
    const before = Number((await lastMessage()).setSize);
    expect(before).toBeGreaterThan(0);
    await markComposerAction();
    await send(PROMPT);
    await browser.waitUntil(feedBusy, { timeout: STREAM_TIMEOUT_MS, timeoutMsg: 'streaming never started' });
    // Stopped once the reply has text, it stays as a stopped message, so the outcome below does not depend on timing.
    await browser.waitUntil(
      async () => {
        const last = await lastMessage();
        return Number(last.setSize) === before + 2 && last.text.length > 0;
      },
      { timeout: STREAM_TIMEOUT_MS, timeoutMsg: 'the slow reply never showed any text' },
    );
    // Same element, now labelled as stop.
    expect(await composerActionIsMarked()).toBe(true);
    await expectAction('stop');
    await clickLikePointer(await $(COMPOSER_ACTION).getElement());
    await browser.waitUntil(async () => !(await feedBusy()), {
      timeout: READY_TIMEOUT_MS,
      timeoutMsg: 'stop did not end the stream',
    });
    expect(await composerActionIsMarked()).toBe(true);
    await expectAction('send');
    // The user's message and the stopped reply joined the conversation.
    expect(Number((await lastMessage()).setSize)).toBe(before + 2);
    // Focus table: Send ↔ Stop stays on the same ComposerAction.
    expect(await activeElement()).toBe(onAction(en.ui.chat.sendSlot.send));
  });

  it('New chat opens an empty chat with focus in the composer', async () => {
    await openRoute(WELCOME);
    await waitForTimeline();
    await clickLikePointer(await buttonNamed(en.chat.sidebar.newChat));
    await browser.waitUntil(async () => (await currentPath()) === paths.route('chat'), {
      timeout: READY_TIMEOUT_MS,
      timeoutMsg: 'New chat did not open the chat route',
    });
    await waitForComposer();
    // Focus table: New chat → the composer.
    await browser
      .waitUntil(async () => (await activeElement()).startsWith('textarea['), { timeout: READY_TIMEOUT_MS })
      .catch(() => undefined);
    expect(await activeElement()).toMatch(/^textarea\[/);
    expect(await articleCount()).toBe(0);
  });

  it('regenerates the last reply: the turn is run again, the chat keeps its length', async () => {
    await openRoute(WELCOME);
    await waitForTimeline();
    const before = await lastMessage();
    expect(before.key).not.toBeNull();
    // Regenerate is on the last reply's actions (A2.40: not on the composer).
    await clickLikePointer(await buttonNamed(en.ui.messageActions.regenerate, LAST_ARTICLE));
    // On a session Regenerate rewinds to before the turn and sends the words again: the ComposerAction is Stop while
    // it streams (the reply's own button leaves), and Send again after.
    await browser.waitUntil(feedBusy, { timeout: STREAM_TIMEOUT_MS, timeoutMsg: 'regenerate never started' });
    await expectAction('stop');
    await waitForStream('regenerate');
    const after = await lastMessage();
    // A new reply in the place of the old one (a new key); nothing was added.
    expect(after.key).not.toBe(before.key);
    expect(after.setSize).toBe(before.setSize);
    expect(after.text.length).toBeGreaterThan(0);
    await expectAction('send');
  });

  it('streamed without a CSP violation', async () => {
    expect(await cspViolationCount()).toBe(0);
  });
});

describe('native chat: real input (XTest on Linux, Quartz on macOS)', function () {
  before(async function () {
    const unavailable = realInputUnavailable();
    if (unavailable !== null) {
      console.warn(`[native chat] real-input suite skipped: ${unavailable}`);
      this.skip();
    }
    await openRoute(WELCOME);
    await waitForTimeline();
    await pointAtApp();
  });

  it('copies a code block with a real click: the label confirms and the clipboard reads back', async () => {
    const { copy, code } = await firstCodeBlock();
    expect(code.length).toBeGreaterThan(0);
    await realClick(copy);
    await browser.waitUntil(async () => (await copy.getAttribute('aria-label')) === en.ui.codeBlock.copied, {
      timeout: READY_TIMEOUT_MS,
      timeoutMsg: 'the copy button never confirmed',
    });
    expect(await readClipboard()).toBe(code);
  });

  it('activates a focused Copy button with a real Enter', async () => {
    const { copy } = await firstCodeBlock();
    // The confirmation from the previous test reverts after a moment.
    await browser.waitUntil(async () => (await copy.getAttribute('aria-label')) === en.ui.codeBlock.copy, {
      timeout: READY_TIMEOUT_MS,
      timeoutMsg: 'the copy button never reverted to its label',
    });
    await browser.execute((target: HTMLElement) => {
      target.focus();
    }, copy);
    realKey('Return');
    await browser.waitUntil(async () => (await copy.getAttribute('aria-label')) === en.ui.codeBlock.copied, {
      timeout: READY_TIMEOUT_MS,
      timeoutMsg: 'Enter on the focused Copy button did not activate it',
    });
  });

  it('Tab and Shift+Tab walk the composer row in order', async () => {
    // The one chat's composer (src/features/code/views/chat/OneChatComposer.tsx): after the field, in DOM order, the
    // options menu's trigger (named "Options, <model>") and the composer action. Nothing else.
    const options = /^button\[.+\|composer-menu-trigger\]$/;
    const row: readonly (string | RegExp)[] = [
      ...(CAPABILITIES.chat.modelPicker || CAPABILITIES.chat.contextTools || CAPABILITIES.chat.usage ? [options] : []),
      onAction(en.ui.chat.sendSlot.send),
    ];
    await browser.execute((selector: string) => {
      document.querySelector<HTMLElement>(selector)?.focus();
    }, COMPOSER);
    const stops = [await activeElement()];
    const step = async (key: string): Promise<void> => {
      const from = stops[stops.length - 1];
      realKey(key);
      await browser.waitUntil(async () => (await activeElement()) !== from, { timeout: 3_000 }).catch(() => undefined);
      stops.push(await activeElement());
    };
    for (const key of [...row.map(() => 'Tab'), ...row.map(() => 'shift+Tab')]) await step(key);
    const composer = stops[0] ?? '';
    expect(composer).toMatch(/^textarea\[/);
    const expected = [composer, ...row, ...row.slice(0, -1).reverse(), composer];
    // A stop that matches its pattern compares as the pattern; any other shows as the element it reached.
    const reached = stops.map((stop, index) => {
      const want = expected[index];
      return want instanceof RegExp && want.test(stop) ? want : stop;
    });
    expect(reached).toEqual(expected);
  });

  it('a real click on Regenerate runs the turn again; the composer action is Stop, then Send', async () => {
    await realClick(await buttonNamed(en.ui.messageActions.regenerate, LAST_ARTICLE));
    await browser.waitUntil(feedBusy, { timeout: STREAM_TIMEOUT_MS, timeoutMsg: 'regenerate never started' });
    await expectAction('stop');
    await waitForStream('regenerate');
    await expectAction('send');
  });

  it('took real input without a CSP violation', async () => {
    expect(await cspViolationCount()).toBe(0);
  });
});
