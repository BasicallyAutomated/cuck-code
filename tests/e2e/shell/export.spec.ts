/**
 * Export in a real browser (capability `export`): "Export…" in the conversation's More menu downloads Markdown and
 * JSON; PDF opens the print view (outside the shell), which is axe-clean in light and dark, prints without its
 * toolbar, and hands Save as PDF to the browser's print dialog. A document's export: documents.export.spec.ts (it
 * goes with the Documents tab). The off states are the unit tests' (tests/unit/export/export-off.test.tsx).
 */
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { paths } from '../../../src/app/route-paths.ts';
import { MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { MESSENGER_IDS } from '../../../src/mocks/messaging.mock.ts';
import { expect, test } from '../fixtures.ts';
import { waitForTimeline } from '../chat/support.ts';
import { en, featureEnabled, fill, reapplyScheme, SCHEMES } from './support.ts';

const RESEARCH = MOCK_CONVERSATION_IDS.research;
const RESEARCH_TITLE = 'How far do swallows migrate?';
const copy = en.exporting;
// Export… is in a messenger conversation's More menu (one chat, step 17: the Chat tab's assistant chats are sessions,
// the one chat's surface, whose header has Share and no export). The print view reads any conversation by id, so it
// is still checked on the assistant one below.
const GROUP = MESSENGER_IDS.designCrit;
const GROUP_TITLE = 'Design crit';

async function openConversationExport(page: Page) {
  await page.getByRole('button', { name: en.chat.thread.actions }).click();
  await page.getByRole('menuitem', { name: copy.action }).click();
  const dialog = page.getByRole('dialog', { name: copy.dialog.conversationTitle });
  await expect(dialog).toBeVisible();
  // The content has loaded once the dialog's status line is gone.
  await expect(dialog.getByRole('status')).toHaveCount(0);
  return dialog;
}

/** Replaces window.print with a counter (the real dialog would block a headless page). */
async function stubPrint(page: Page): Promise<void> {
  await page.evaluate(() => {
    const target = window as unknown as { printed: number };
    target.printed = 0;
    window.print = () => {
      target.printed += 1;
    };
  });
}

test.describe('conversation export', () => {
  test.skip(
    !featureEnabled('chat') || !CAPABILITIES.export.conversations,
    'chat or export.conversations is off in this build',
  );

  test('Export… downloads Markdown with the chosen parts, then JSON', async ({ page, scenario, a11y }) => {
    await scenario.goto({ conversationId: GROUP });
    await waitForTimeline(page);
    const dialog = await openConversationExport(page);
    await a11y.expectNoViolations();
    const [markdown] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: copy.actions.download }).click(),
    ]);
    expect(markdown.suggestedFilename()).toBe('design-crit.md');
    const text = await readFile(await markdown.path(), 'utf8');
    expect(text.startsWith(`# ${GROUP_TITLE}`)).toBe(true);
    await expect(dialog).toBeHidden();

    const again = await openConversationExport(page);
    await again.getByRole('radio', { name: copy.formats.json.label }).click();
    const [json] = await Promise.all([
      page.waitForEvent('download'),
      again.getByRole('button', { name: copy.actions.download }).click(),
    ]);
    const parsed = JSON.parse(await readFile(await json.path(), 'utf8')) as { kind: string; messages: unknown[] };
    expect(parsed.kind).toBe('conversation');
    expect(parsed.messages.length).toBeGreaterThan(1);
  });

  test('PDF opens the print view; Back returns to the conversation', async ({ page, scenario }) => {
    test.skip(!CAPABILITIES.export.pdf, 'export.pdf is off in this build');
    await scenario.goto({ conversationId: GROUP });
    await waitForTimeline(page);
    const dialog = await openConversationExport(page);
    await dialog.getByRole('radio', { name: copy.formats.pdf.label }).click();
    await dialog.getByRole('button', { name: copy.actions.print }).click();
    await expect(page).toHaveURL(new RegExp(`${paths.print('conversation', GROUP)}\\?include=`));
    await expect(page.getByRole('heading', { level: 1, name: GROUP_TITLE })).toBeVisible();
    await expect(page).toHaveTitle(fill(copy.print.pageTitle, { title: GROUP_TITLE }));
    await page.getByRole('button', { name: copy.print.back }).click();
    await expect(page).toHaveURL(new RegExp(`${paths.conversation(GROUP)}$`));
  });
});

test.describe('the print view', () => {
  test.skip(!CAPABILITIES.export.pdf, 'export.pdf is off in this build');

  for (const scheme of SCHEMES) {
    test.describe(scheme, () => {
      test.use({ colorScheme: scheme });

      test(`a conversation is axe-clean and prints without its toolbar (${scheme})`, async ({
        page,
        scenario,
        a11y,
        dataUi,
      }) => {
        test.skip(!featureEnabled('chat'), 'chat is disabled');
        await scenario.gotoPath(
          paths.print('conversation', RESEARCH, ['metadata', 'citations', 'toolCalls', 'thinking']),
        );
        await reapplyScheme(page, scheme);
        const region = page.getByRole('region', { name: fill(copy.print.region, { title: RESEARCH_TITLE }) });
        await expect(region.getByRole('heading', { level: 1, name: RESEARCH_TITLE })).toBeVisible();
        await expect(region.getByRole('article').first()).toBeVisible();
        await a11y.expectNoViolations();
        await dataUi.expectAllStamped();

        const save = page.getByRole('button', { name: copy.print.save });
        await expect(save).toBeVisible();
        await stubPrint(page);
        await save.click();
        expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);

        // On paper: no toolbar, the light scheme whatever the theme.
        await page.emulateMedia({ media: 'print' });
        await expect(save).toBeHidden();
        const printed = await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme);
        expect(printed).toBe('light');
        await page.emulateMedia({ media: 'screen' });
      });
    });
  }
});
