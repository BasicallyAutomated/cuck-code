/**
 * A crew in the app (A2.7, A2.33): the mock agent's "split this across subagents" starts six nested subagents in a
 * server-hosted session, and the Code tab reads them through the sessions transport — `listCodeSubagents`, `code.crew`
 * realtime events, `actOnCodeSubagent` from a card, each subagent's transcript — with no crew handed to it:
 *  - the bar counts them ("6 subagents · 5 working · 1 waiting on you · … · 6 of 6 allowed");
 *  - the panel's tree indents each level under the one that started it; each card's "doing now" comes from its
 *    current tool call and its model line says which model and why (the router's reason);
 *  - the deepest subagent's question waits in the PARENT's transcript, labelled with who asked; allowing it lets it
 *    finish, and the bar stops counting it as waiting;
 *  - pausing a card holds that subagent before it finishes; resuming lets it go on;
 *  - opening a subagent shows its transcript with the trail back to the session (under the panel on a wide screen,
 *    a full sheet on a phone).
 */
import type { Locator, Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { AGENT_SCRIPT } from '../../../src/mocks/code/script.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, openAgentSection } from './support.ts';

const copy = en.code;
const crew = en.ui.chat.crew;
const projectUrl = (): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID }).toString()}`;

const PROMPT = 'split this across subagents';
const bar = (page: Page) => page.locator('[data-ui="crew-bar"]');
const cards = (page: Page) => page.locator('[data-ui="subagent-card"]');
/** A card by its exact title ("Parser" is not "Edit the parser"). */
const card = (page: Page, title: string) => cards(page).filter({ has: page.getByText(title, { exact: true }) });

async function depths(page: Page): Promise<string[]> {
  return cards(page).evaluateAll((elements) => elements.map((element) => element.getAttribute('data-depth') ?? ''));
}

async function tallEnough(scope: Locator): Promise<void> {
  for (const button of await scope.getByRole('button').all()) {
    // 44 px, give or take sub-pixel rounding (a box measured at 43.9999).
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
  }
}

test.describe('code: a crew of subagents', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  test('wide: the bar, the tree, doing-now and the model line, a question in the parent, pause, a transcript', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.setTimeout(90_000);
    await scenario.gotoPath(projectUrl());
    test.skip(await isCompact(page), 'phones: the next test');
    const show = page.getByRole('button', { name: copy.workspace.showAgent });
    await expect(
      page.getByRole('button', {
        name: new RegExp(`^(${copy.workspace.showAgent}|${copy.workspace.hideAgent})$`, 'u'),
      }),
    ).toBeVisible();
    if ((await show.count()) > 0) await show.click();
    const composer = page.getByRole('textbox', { name: copy.agent.composer.cuck });
    await expect(composer).toBeEnabled({ timeout: 15_000 });
    await composer.fill(PROMPT);
    // Enter sends what the composer holds once the page has taken the text in (its Send enables then); Firefox once
    // read the Enter before the filled text reached the component, and nothing was sent (2026-11-19, two specs).
    await expect(
      page.locator('[data-ui="agent-composer"]').getByRole('button', { name: en.ui.chat.sendSlot.send }),
    ).toBeEnabled();
    await composer.press('Enter');

    await openAgentSection(page, copy.crew.label);
    await expect(bar(page)).toContainText('6 subagents', { timeout: 20_000 });
    await expect(bar(page)).toContainText('1 waiting on you', { timeout: 20_000 });
    await expect(bar(page)).toContainText('5 working');
    await expect(bar(page)).toContainText('6 of 6 allowed');

    // The panel: the tree, the doing-now lines, the model and why.
    await page.getByRole('button', { name: /6 subagents/ }).click();
    await expect(cards(page)).toHaveCount(6);
    expect(await depths(page)).toEqual(['0', '1', '2', '0', '1', '2']);
    const left = async (title: string) => (await card(page, title).boundingBox())?.x ?? 0;
    expect(await left('Map the server')).toBeGreaterThan(await left('Survey'));
    expect(await left('Read the routes')).toBeGreaterThan(await left('Map the server'));
    await expect(card(page, 'Read the routes')).toContainText('Now: read_file server/routes.ts');
    await expect(card(page, 'Survey')).toContainText(
      'Model: mock-standard, because standard: contained change in 2 files',
    );
    await expect(card(page, 'Map the server')).toContainText('Model: mock-fast, because fast: explore');
    await a11y.expectNoViolations();

    // Pause one before it finishes.
    await page.getByRole('button', { name: crew.action.pause.replace('{title}', 'Survey') }).click();
    await expect(card(page, 'Survey')).toContainText(crew.status.paused);

    // The question in the parent's transcript, labelled with who asked; allowing it lets that subagent finish.
    await openAgentSection(page, copy.agent.tabs.chat);
    const chat = page.getByRole('region', { name: copy.agent.transcript });
    const question = chat.getByRole('group', { name: /asked by Edit the parser$/u });
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: en.ui.code.parts.permission.decision.allow_once }).click();
    await openAgentSection(page, copy.crew.label);
    await expect(card(page, 'Edit the parser')).toContainText(crew.status.done, { timeout: 20_000 });
    await expect(bar(page)).not.toContainText('waiting on you');

    // Survey stays held while paused (everything below it finishes); resuming lets it finish.
    await expect(card(page, 'Map the server')).toContainText(crew.status.done, { timeout: 20_000 });
    await expect(card(page, 'Parser')).toContainText(crew.status.done);
    await page.waitForTimeout(1_000);
    await expect(card(page, 'Survey')).toContainText(crew.status.paused);
    await expect(card(page, 'Survey')).not.toContainText(crew.status.done);
    await page.getByRole('button', { name: crew.action.resume.replace('{title}', 'Survey') }).click();
    await expect(card(page, 'Survey')).toContainText(crew.status.done, { timeout: 20_000 });
    await openAgentSection(page, copy.agent.tabs.chat);
    await expect(chat).toContainText('Both lines of work are done', { timeout: 20_000 });
    await openAgentSection(page, copy.crew.label);

    // A subagent's transcript, with the trail back to the session.
    await page.getByRole('button', { name: crew.action.open.replace('{title}', 'Read the routes') }).click();
    const trail = page.getByRole('navigation', { name: crew.transcript.trail });
    await expect(trail).toBeVisible();
    await expect(trail).toContainText(/Session.*Survey.*Map the server.*Read the routes/s);
    await expect(page.locator('[data-ui="subagent-messages"]')).toContainText('Read server/routes.ts.');
    await a11y.expectNoViolations();
  });

  test('phone: the bar in the More view, the panel a bottom sheet, touch-sized cards, a transcript sheet', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.setTimeout(90_000);
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    const composer = page.getByRole('textbox', { name: copy.agent.composer.cuck });
    await expect(composer).toBeEnabled({ timeout: 15_000 });
    await composer.fill(PROMPT);
    // Send once the page has taken the text in (it enables then). A phone sends with the button: on a touch screen
    // Enter is a newline (the one chat keyboard, src/app/chat-surface/composer).
    const sendButton = page
      .locator('[data-ui="agent-composer"]')
      .getByRole('button', { name: en.ui.chat.sendSlot.send });
    await expect(sendButton).toBeEnabled();
    await sendButton.click();
    // The phone's Chat view is the conversation alone; the agent's sections (the crew among them) are its More view.
    await expect(page.getByText(AGENT_SCRIPT.crew.intro)).toBeVisible({ timeout: 20_000 });
    await page
      .getByRole('tablist', { name: en.ui.chat.phone.views })
      .getByRole('tab', { name: en.ui.chat.phone.more })
      .click();
    await expect(bar(page)).toContainText('6 subagents', { timeout: 20_000 });
    await expect(bar(page)).toContainText('1 waiting on you', { timeout: 20_000 });
    await expect(cards(page)).toHaveCount(0); // closed until tapped

    await page.getByRole('button', { name: /6 subagents/ }).click();
    const sheet = page.getByRole('dialog', { name: crew.label });
    await expect(sheet).toBeVisible();
    await expect(cards(page)).toHaveCount(6);
    expect(await depths(page)).toEqual(['0', '1', '2', '0', '1', '2']);
    const sheetBox = await sheet.boundingBox();
    for (const element of await cards(page).all()) {
      expect((await element.boundingBox())?.width ?? 0).toBeGreaterThan((sheetBox?.width ?? 0) * 0.6);
      await tallEnough(element);
    }
    await a11y.expectNoViolations();

    // Opening one from the sheet: a full sheet of its transcript, with the trail back.
    await page.getByRole('button', { name: crew.action.open.replace('{title}', 'Tokens') }).click();
    await expect(page.getByRole('navigation', { name: crew.transcript.trail })).toBeVisible();
    await expect(page.locator('[data-ui="subagent-messages"]')).toContainText('Teach the tokenizer');
  });
});
