/**
 * The one-line composer and its one options menu in a real engine (A2.40, UI-SPEC § 6 and § 15):
 *
 *  - the composer's line holds exactly four things — Add, the text, Options and the send slot — in the chat app at
 *    desktop and phone size, and in the kit's sample; the negative control puts one control back on the line (a
 *    Regenerate button, as before the pass) and the same check names it;
 *  - the menu holds the model, effort, web search and the tools (memory, connectors, knowledge) and voice;
 *  - the keyboard runs it: ↓/↑ between rows, Enter or → into the model list, ← back, Escape closes and focus returns
 *    to the trigger; on the compact layout it is a bottom sheet titled "Options for this chat".
 */
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { t } from '../../../src/copy/index.ts';
import { ComposerSample } from '../../../src/features/dev-gallery/sections/composer-sample.tsx';
import { ComposerField, IconButton, Menu } from '@cuckcode/ui';
import { ComposerMenu } from '@cuckcode/chat-ui';
import { paths } from '../../../src/app/route-paths.ts';
import { createChatBrowserEnv, renderApp, until, type ChatBrowserEnv } from '../chat/harness.tsx';

let env: ChatBrowserEnv | undefined;
afterEach(async () => {
  await cleanup();
  env?.dispose();
  env = undefined;
  document.documentElement.removeAttribute('data-layout');
});

/**
 * What sits on the composer's line, in order, as roles: the leading control, the text and each control of the
 * actions (a menu or options trigger, the send slot). Anything else on the line shows up as an extra entry.
 */
function composerLine(field: Element): string[] {
  const kinds: string[] = [];
  for (const part of field.children) {
    for (const control of part.querySelectorAll<HTMLElement>('button, textarea, [contenteditable="true"]')) {
      // A control inside another control's popup does not sit on the line.
      if (control.closest('[role="dialog"], [role="menu"]') !== null) continue;
      if (control.tagName === 'TEXTAREA' || control.isContentEditable) kinds.push('text');
      else if (control.dataset['ui'] === 'composer-menu-trigger') kinds.push('options');
      else if (control.getAttribute('aria-haspopup') === 'menu') kinds.push('add');
      else if (control.dataset['ui'] === 'composer-action') kinds.push('send');
      else kinds.push(`other:${control.getAttribute('aria-label') ?? control.textContent}`);
    }
  }
  return kinds;
}

const ONE_LINE = ['add', 'text', 'options', 'send'];

function field(): Element {
  const found = document.querySelector('[data-ui="composer-field"]');
  if (found === null) throw new Error('no composer');
  return found;
}

describe('the composer line', () => {
  for (const size of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'phone', width: 390, height: 844 },
  ]) {
    it(`holds Add, the text, Options and Send in the chat (${size.name})`, { timeout: 60_000 }, async () => {
      env = createChatBrowserEnv();
      await env.apiHandle.ready;
      // New chat's composer: the Chat tab's own (an open chat is the one chat's surface since one chat step 17).
      // (On a phone /chat is the list: New chat opens the composer with `compose` in the location state.)
      await renderApp(env, { pathname: paths.route('chat'), state: { compose: true } }, size);
      await until(() => document.querySelector('[data-ui="composer-menu-trigger"]') !== null, 20_000, 'composer');
      expect(composerLine(field())).toEqual(ONE_LINE);
      // One line: the controls share the text's row (the field is not a two-row card).
      const text = field().querySelector('textarea');
      const options = field().querySelector('[data-ui="composer-menu-trigger"]');
      if (text === null || options === null) throw new Error('composer parts missing');
      const textBox = text.getBoundingClientRect();
      const optionsBox = options.getBoundingClientRect();
      expect(optionsBox.top).toBeLessThan(textBox.bottom);
      expect(optionsBox.bottom).toBeGreaterThan(textBox.top);
    });
  }

  it('the kit sample holds the same four things', async () => {
    await render(
      <div style={{ inlineSize: '768px' }}>
        <ComposerSample />
      </div>,
    );
    expect(composerLine(field())).toEqual(ONE_LINE);
  });

  it('negative control: a control put back on the line is named by the check', async () => {
    await render(
      <div style={{ inlineSize: '768px' }}>
        <ComposerField
          label={t('gallery.forms.messageLabel')}
          value=""
          onChange={() => undefined}
          leading={<Menu label={t('gallery.assistantParts.composer.add')} icon="plus" items={[]} />}
          actions={
            <>
              <ComposerMenu sections={[]} />
              <IconButton icon="regenerate" label={t('chat.message.regenerate')} />
            </>
          }
        />
      </div>,
    );
    const line = composerLine(field());
    expect(line).not.toEqual(ONE_LINE);
    expect(line).toContain(`other:${t('chat.message.regenerate')}`);
  });
});

describe('the options menu', () => {
  it('holds the model, effort, web search, the tools and voice', async () => {
    const screen = await render(
      <div style={{ inlineSize: '768px', paddingBlockStart: '32rem' }}>
        <ComposerSample />
      </div>,
    );
    await userEvent.click(screen.getByRole('button', { name: /^Options/ }));
    const menu = document.querySelector('[data-ui="composer-menu"]');
    if (menu === null) throw new Error('menu not open');
    const text = menu.textContent;
    for (const row of [
      t('gallery.assistantParts.modelLabel'),
      t('gallery.assistantParts.composer.effort'),
      t('gallery.assistantParts.composer.webSearch'),
      t('gallery.assistantParts.composer.memory'),
      t('gallery.assistantParts.composer.connectors'),
      t('gallery.assistantParts.composer.knowledge'),
      t('gallery.assistantParts.composer.voice'),
    ]) {
      expect(text).toContain(row);
    }
    expect(screen.getByRole('switch', { name: t('gallery.assistantParts.composer.webSearch') })).toBeVisible();
  });

  it('runs from the keyboard and gives focus back to its trigger', async () => {
    const screen = await render(
      <div style={{ inlineSize: '768px', paddingBlockStart: '32rem' }}>
        <ComposerSample />
      </div>,
    );
    const trigger = screen.getByRole('button', { name: /^Options/ });
    await userEvent.click(trigger);
    const model = screen.getByRole('button', { name: new RegExp(t('gallery.assistantParts.modelLabel')) });
    await until(() => document.activeElement === model.element(), 2_000, 'focus on the first row');
    // ↓ moves to the next row's control (the effort segments).
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement?.closest('[data-composer-menu-row]')?.textContent).toContain(
      t('gallery.assistantParts.composer.effort'),
    );
    // ↑ back, → opens the model list, whose current model is checked.
    await userEvent.keyboard('{ArrowUp}{ArrowRight}');
    await until(
      () => document.querySelector('[data-ui="composer-menu"]')?.getAttribute('data-view') === 'model',
      2_000,
      'the model list',
    );
    expect(screen.getByRole('radio', { name: new RegExp(t('gallery.assistantParts.models.swift')) })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // ← returns to the main view; Escape closes and focus goes back to the trigger.
    await userEvent.keyboard('{ArrowLeft}');
    await until(
      () => document.querySelector('[data-ui="composer-menu"]')?.getAttribute('data-view') === 'main',
      2_000,
      'the main view',
    );
    await userEvent.keyboard('{Escape}');
    await until(() => document.querySelector('[data-ui="composer-menu"]') === null, 2_000, 'the menu closing');
    expect(document.activeElement).toBe(trigger.element());
  });

  it('is a bottom sheet titled "Options for this chat" on the compact layout', async () => {
    document.documentElement.setAttribute('data-layout', 'compact');
    const screen = await render(
      <div style={{ inlineSize: '358px' }}>
        <ComposerSample />
      </div>,
    );
    await userEvent.click(screen.getByRole('button', { name: /^Options/ }));
    const sheet = screen.getByRole('dialog', { name: t('ui.composerMenu.title') });
    await expect.element(sheet).toBeVisible();
    expect(sheet.element().textContent).toContain(t('ui.composerMenu.title'));
  });
});
