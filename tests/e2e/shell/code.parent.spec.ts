/**
 * Parent by request on the crew cards (A5.63): the mock agent's "have qwen 3.8 do it" names Qwen as the worker, checks
 * its round itself, sends corrections for a second round, then escalates to a stronger model with its reason written
 * down (src/mocks/code/parent-script.ts), and the Code tab reads it through the sessions transport:
 *  - each worker card says its model and the words it was asked by, its round, its tokens beside its cost, and the
 *    escalated worker whom it took over from, and why;
 *  - the crew bar ends with the savings line (the workers' spend against the parent alone); on a phone the crew sheet
 *    starts with it, and the cards are touch-sized.
 * The six-subagent walk (tests/e2e/shell/code.crew.spec.ts) is the control: its routed cards keep "Model: …, because …"
 * and its bar has no savings line.
 */
import type { Locator, Page } from '@playwright/test';
import { paths } from '../../../src/app/route-paths.ts';
import { CODE_PROJECT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_PROJECT_ID } from '../../../src/mocks/code.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, isCompact, openAgentSection } from './support.ts';

const copy = en.code;
const crew = en.ui.chat.crew;
const projectUrl = (): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_PROJECT_PARAM]: SAMPLE_PROJECT_ID }).toString()}`;

const PROMPT = 'have qwen 3.8 do it';
const bar = (page: Page) => page.locator('[data-ui="crew-bar"]');
const cards = (page: Page) => page.locator('[data-ui="subagent-card"]');
const card = (page: Page, title: string) => cards(page).filter({ has: page.getByText(title, { exact: true }) });

/** The scripted figures: $0.078 spent by the workers; their 39,600 in / 6,700 out at the parent's $15 / $75 ≈ $1.10. */
const SAVINGS = crew.workerSpend.line
  .replace('{workers}', '$0.08')
  .replace('{model}', 'claude-opus-5-5')
  .replace('{alone}', '$1.10');
const QWEN_LINE = crew.card.worker.namedAsked.replace('{model}', 'Qwen 3.8 Coder').replace('{asked}', 'qwen 3.8');
const SONNET_LINE = crew.card.worker.named.replace('{model}', 'Claude Sonnet 5');
const ESCALATION = crew.card.worker.escalation
  .replace('{from}', 'qwen3p8-coder')
  .replace('{reason}', 'It failed the time-zone tests after two rounds of corrections');

async function send(page: Page): Promise<void> {
  const composer = page.getByRole('textbox', { name: copy.agent.composer.cuck });
  await expect(composer).toBeEnabled({ timeout: 15_000 });
  await composer.fill(PROMPT);
  await expect(
    page.locator('[data-ui="agent-composer"]').getByRole('button', { name: en.ui.chat.sendSlot.send }),
  ).toBeEnabled();
  await composer.press('Enter');
}

async function expectWorkers(page: Page): Promise<void> {
  const qwen = card(page, 'Parse ISO dates');
  await expect(qwen).toContainText(QWEN_LINE);
  await expect(qwen).toContainText(crew.card.worker.round.replace('{round}', '2'));
  await expect(qwen).toContainText(crew.card.worker.tokens.replace('{input}', '27,600').replace('{output}', '4,500'));
  // The server's reason for the model is the parent's choice in other words: the card does not repeat it.
  await expect(qwen).not.toContainText('named by the parent');
  await expect(qwen.locator('[data-ui="subagent-escalation"]')).toHaveCount(0);
  const sonnet = card(page, 'Fix the time-zone offset');
  await expect(sonnet).toContainText(SONNET_LINE);
  await expect(sonnet).toContainText(crew.card.worker.round.replace('{round}', '1'));
  await expect(sonnet.locator('[data-ui="subagent-escalation"]')).toHaveText(ESCALATION);
}

async function tallEnough(scope: Locator): Promise<void> {
  for (const button of await scope.getByRole('button').all()) {
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5);
  }
}

test.describe('code: parent by request on the crew cards', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  test('wide: the worker cards, the escalation and its reason, the savings line in the bar', async ({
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
    await send(page);

    const chat = page.getByRole('region', { name: copy.agent.transcript });
    await expect(chat).toContainText('Done, and checked', { timeout: 30_000 });
    await openAgentSection(page, en.code.crew.label);
    await expect(bar(page)).toContainText('2 subagents');
    await expect(bar(page).locator('[data-ui="crew-worker-spend"]')).toContainText(SAVINGS);
    await page.getByRole('button', { name: /2 subagents/u }).click();
    await expect(cards(page)).toHaveCount(2);
    await expectWorkers(page);
    await a11y.expectNoViolations();
  });

  test('phone: the crew sheet starts with the savings line; the worker cards, touch-sized', async ({
    page,
    scenario,
    a11y,
  }) => {
    test.setTimeout(90_000);
    await scenario.gotoPath(projectUrl());
    test.skip(!(await isCompact(page)), 'the phone view is the compact layout');
    await send(page);

    await expect(bar(page).locator('[data-ui="crew-worker-spend"]')).toContainText(SAVINGS, { timeout: 30_000 });
    // The savings phrase wraps inside the bar instead of running off a narrow screen.
    const barBox = await bar(page).boundingBox();
    const phraseBox = await bar(page).locator('[data-ui="crew-worker-spend"]').boundingBox();
    expect((phraseBox?.x ?? 0) + (phraseBox?.width ?? 0)).toBeLessThanOrEqual(
      (barBox?.x ?? 0) + (barBox?.width ?? 0) + 1,
    );
    await page.getByRole('button', { name: /2 subagents/u }).click();
    const sheet = page.getByRole('dialog', { name: crew.label });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-ui="crew-worker-spend"]')).toContainText(SAVINGS);
    await expect(sheet.locator('[data-ui="crew-worker-spend"]')).toContainText(
      crew.workerSpend.count.other.replace('{count}', '2'),
    );
    await expect(cards(page)).toHaveCount(2);
    await expectWorkers(page);
    for (const element of await cards(page).all()) await tallEnough(element);
    await a11y.expectNoViolations();
  });
});
