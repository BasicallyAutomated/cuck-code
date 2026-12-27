/**
 * The chat canvas in a real browser (capability `chat.canvas`), in a chat on sessions: asking for a draft gives a
 * reply whose card opens the document beside the chat (a SplitPane on expanded layouts, a Sheet on medium and
 * compact); typing autosaves; Close returns focus; the URL reopens it after a reload. Axe and the data-ui stamp run
 * with the canvas open, in light and dark. Asking to make it shorter adds a version the canvas
 * switches to (a session send names the open document); stepping back shows the earlier version read-only.
 */
import type { Locator, Page } from '@playwright/test';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { CANVAS_REPLY, MOCK_CONVERSATION_IDS } from '../../../src/mocks/chat.mock.ts';
import { seedDocuments } from '../../../src/mocks/documents.mock.ts';
import { expectCodeEditorText } from '../../harness/code-editor.ts';
import { expect, test } from '../fixtures.ts';
import { action, activeElement, articles, composer, en, fill, waitForTimeline } from './support.ts';

// The build under test has the canvas only while its switch is on (its off state: the chat unit tests).
test.skip(!CAPABILITIES.chat.canvas, 'chat.canvas is off');

const EMPTY = { conversationId: 'conv-empty' } as const;
const RICH = CAPABILITIES.chat.richCanvas;

/** The document's markdown in the canvas: the field's value, or the rich editor's "Markdown" view (then back). */
async function expectMarkdown(panel: Locator, markdown: string): Promise<void> {
  const body = panel.getByRole('textbox', { name: en.chat.canvas.bodyLabel });
  if (!RICH) {
    await expect(body).toHaveValue(markdown);
    return;
  }
  await panel.getByRole('button', { name: en.ui.richText.format.markdown, exact: true }).click();
  await expectCodeEditorText(body, markdown);
  await panel.getByRole('button', { name: en.ui.richText.view.rich, exact: true }).click();
  await expect(body).toHaveAttribute('contenteditable', 'true');
}
const SEEDED = (() => {
  const [first] = seedDocuments();
  if (first === undefined) throw new Error('no seeded document');
  return first;
})();

const layoutOf = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => document.documentElement.dataset['layout']);

/** The open canvas: the side pane (expanded) or the Sheet (medium, compact). */
async function canvas(page: Page, title: string = CANVAS_REPLY.title): Promise<Locator> {
  return (await layoutOf(page)) === 'expanded'
    ? page.getByRole('region', { name: fill(en.chat.canvas.region, { title }) })
    : page.getByRole('dialog', { name: en.chat.canvas.label });
}

/**
 * Sends `text` from the open chat's composer: the one chat's, once it is there. `/chat/<conversation>` shows the chat
 * store's view (its composer too) while it learns the conversation is an imported session, then opens that session:
 * words typed into the first composer leave with it.
 */
async function send(page: Page, text: string): Promise<void> {
  await expect(page.getByRole('textbox', { name: en.code.chats.composerLabel })).toBeEditable({ timeout: 20_000 });
  await composer(page).fill(text);
  // The Send button: on touch devices Enter is a newline.
  await action(page).click();
}

/** Closes the canvas the way its layout offers (the pane's Close, the Sheet's Close). */
async function closeCanvas(page: Page, panel: Locator): Promise<void> {
  const name = (await layoutOf(page)) === 'expanded' ? en.chat.canvas.close : en.ui.dialog.close;
  await panel.getByRole('button', { name, exact: true }).click();
  await expect(panel).toBeHidden();
}

async function draft(page: Page): Promise<Locator> {
  await send(page, 'Please draft a launch plan for the beta');
  // The reply's card (its words are the agent's own). On a phone the canvas opens as a modal sheet as soon as the reply completes, which hides the feed
  // from the accessibility tree: the card is looked for whether or not the sheet is already over it.
  await expect(
    articles(page)
      .last()
      .getByRole('group', {
        name: fill(en.ui.documentCard.label.created, { title: CANVAS_REPLY.title }),
        includeHidden: true,
      }),
  ).toBeVisible({ timeout: 20_000 });
  const panel = await canvas(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('textbox', { name: en.chat.canvas.titleLabel })).toHaveValue(CANVAS_REPLY.title);
  expect(new URL(page.url()).searchParams.get('canvas')).not.toBeNull();
  return panel;
}

test('draft, edit, autosave, a shorter version, step back, close', async ({ page, scenario }) => {
  await scenario.goto(EMPTY);
  await expect(composer(page)).toBeVisible();
  const panel = await draft(page);

  // Typing saves on its own.
  const body = panel.getByRole('textbox', { name: en.chat.canvas.bodyLabel });
  await body.click();
  await body.press('End');
  await body.pressSequentially(' Ship it.');
  await expect(panel.getByText(en.ui.documentEditor.save.saved, { exact: true })).toBeVisible({ timeout: 10_000 });

  // The phone's Sheet is modal: close it to reach the composer (focus goes back there).
  if ((await layoutOf(page)) !== 'expanded') {
    await closeCanvas(page, panel);
    await expect(composer(page)).toBeFocused();
  }
  // The send names the document in front of the person, so the reply edits it into a second version.
  await send(page, 'Can you make it shorter?');
  // The reply's card says it edited the document (its words are the agent's own, as the draft's are).
  await expect(
    articles(page)
      .last()
      .getByRole('group', {
        name: fill(en.ui.documentCard.label.edited, { title: CANVAS_REPLY.title }),
        includeHidden: true,
      }),
  ).toBeVisible({ timeout: 20_000 });
  const reopened = await canvas(page);
  await expect(reopened).toBeVisible();
  await expectMarkdown(reopened, CANVAS_REPLY.shorterBody);
  await expect(reopened.getByText(fill(en.ui.branchNavigator.counter, { index: 2, count: 2 }))).toBeVisible();

  // The earlier version, read-only, then back.
  await reopened.getByRole('button', { name: en.ui.branchNavigator.previous }).click();
  await expect(reopened.getByText(fill(en.chat.canvas.version.title, { index: 1, count: 2 }))).toBeVisible();
  await expect(reopened.getByRole('heading', { name: 'Audience' })).toBeVisible();
  await reopened.getByRole('button', { name: en.chat.canvas.version.latest }).click();
  await expectMarkdown(reopened, CANVAS_REPLY.shorterBody);

  // Close: focus returns to the composer (the canvas opened on its own), never to <body>.
  await closeCanvas(page, reopened);
  await expect(composer(page)).toBeFocused();
  expect(new URL(page.url()).searchParams.get('canvas')).toBeNull();
});

test('a card opens the canvas on its title; closing returns to the card', async ({ page, scenario }) => {
  await scenario.goto(EMPTY);
  const panel = await draft(page);
  await closeCanvas(page, panel);

  const open = articles(page).last().getByRole('button', { name: en.ui.documentCard.open });
  await open.click();
  const reopened = await canvas(page);
  await expect(reopened.getByRole('textbox', { name: en.chat.canvas.titleLabel })).toBeFocused();
  await closeCanvas(page, reopened);
  await expect(open).toBeFocused();
  expect(await activeElement(page)).not.toBe('body');
});

test('"Download as .md" hands the document to the browser through the platform adapter', async ({ page, scenario }) => {
  await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.research }, undefined, { canvas: SEEDED.id });
  await waitForTimeline(page);
  const panel = await canvas(page, SEEDED.title);
  await expect(panel.getByRole('textbox', { name: en.chat.canvas.bodyLabel })).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    panel.getByRole('button', { name: en.chat.canvas.download }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^[\p{L}\p{N}-]+\.md$/u);
  const path = await download.path();
  const { readFile } = await import('node:fs/promises');
  expect(await readFile(path, 'utf8')).toBe(SEEDED.body);
});

test('the URL opens the canvas (a reload, a shared link)', async ({ page, scenario }) => {
  // A fresh backend: a seeded document beside a seeded conversation.
  await scenario.goto({ conversationId: MOCK_CONVERSATION_IDS.research }, undefined, { canvas: SEEDED.id });
  await waitForTimeline(page);
  const panel = await canvas(page, SEEDED.title);
  await expect(panel.getByRole('textbox', { name: en.chat.canvas.titleLabel })).toHaveValue(SEEDED.title);
  await scenario.reload();
  await waitForTimeline(page);
  await expect(
    (await canvas(page, SEEDED.title)).getByRole('textbox', { name: en.chat.canvas.bodyLabel }),
  ).toBeVisible();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the open canvas passes axe (${scheme})`, async ({ page, scenario, a11y, dataUi }) => {
    await scenario.goto(EMPTY);
    await page.emulateMedia({ colorScheme: scheme });
    const panel = await draft(page);
    await expect(panel.getByRole('textbox', { name: en.chat.canvas.bodyLabel })).toBeVisible();
    await a11y.expectNoViolations();
    await dataUi.expectAllStamped();
  });
}
