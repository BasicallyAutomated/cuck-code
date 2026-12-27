/**
 * The Agents tab's settings sections end to end (real MockBackend in api.worker, real import worker): custom
 * instructions saved and kept, the memory switch, and importing a ChatGPT export — read in the worker, previewed,
 * imported, then listed in the chat. Named `agents.*.spec.ts`, so `pnpm feature:remove agents` takes it.
 */
import { CAPABILITIES } from '../../../config/capabilities.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, fill, openSettings, SAMPLE_PAGE, SCHEMES, settingsDialog } from './support.ts';

const EXPORT = JSON.stringify([
  {
    id: 'e2e-gpt-1',
    title: 'Packing list for Lisbon',
    create_time: 1_760_000_000,
    current_node: 'a',
    mapping: {
      u: {
        id: 'u',
        parent: null,
        children: ['a'],
        message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['What should I pack?'] } },
      },
      a: {
        id: 'a',
        parent: 'u',
        children: [],
        message: {
          author: { role: 'assistant' },
          content: { content_type: 'text', parts: ['Layers and good shoes.'] },
        },
      },
    },
  },
  {
    id: 'e2e-gpt-2',
    title: 'Sourdough timing',
    create_time: 1_760_100_000,
    current_node: 'u',
    mapping: {
      u: {
        id: 'u',
        parent: null,
        children: [],
        message: {
          author: { role: 'user' },
          content: { content_type: 'text', parts: ['When do I feed the starter?'] },
        },
      },
    },
  },
]);

test.describe('Personalization', () => {
  test.skip(
    !featureEnabled('agents') || !CAPABILITIES.agents.personalization,
    'the agents tab or its personalization section is off',
  );

  test('saved instructions are kept when the dialog opens again; memory turns off at once', async ({
    page,
    scenario,
  }) => {
    await scenario.goto(SAMPLE_PAGE);
    let dialog = await openSettings(page, 'ai');
    const about = dialog.getByRole('textbox', { name: fill(en.agents.personalization.aboutYou.label) });
    await expect(about).toBeVisible();
    await about.fill('I run a small bakery.');
    await dialog.getByRole('button', { name: en.agents.personalization.save }).click();
    await expect(dialog.getByRole('button', { name: en.agents.personalization.save })).not.toHaveAttribute(
      'aria-busy',
      'true',
    );
    const memory = dialog.getByRole('switch', { name: en.agents.personalization.memory.label });
    await expect(memory).toBeChecked();
    await memory.click();
    await expect(memory).not.toBeChecked();

    await dialog.getByRole('button', { name: en.ui.dialog.close }).click();
    await expect(settingsDialog(page)).toHaveCount(0);
    dialog = await openSettings(page, 'ai');
    await expect(dialog.getByRole('textbox', { name: fill(en.agents.personalization.aboutYou.label) })).toHaveValue(
      'I run a small bakery.',
    );
    await expect(dialog.getByRole('switch', { name: en.agents.personalization.memory.label })).not.toBeChecked();
  });
});

test.describe('Import conversations', () => {
  test.skip(!featureEnabled('agents') || !CAPABILITIES.agents.import, 'the agents tab or its import section is off');

  for (const scheme of SCHEMES) {
    test(`a ChatGPT export is read in the worker, previewed and imported (${scheme})`, async ({
      page,
      scenario,
      a11y,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await scenario.goto(SAMPLE_PAGE);
      const settings = await openSettings(page, 'data');
      await settings.getByRole('button', { name: en.agents.import.open }).click();
      const dialog = page.getByRole('dialog', { name: en.agents.import.dialog.title });
      await expect(dialog).toBeVisible();
      await dialog.locator('input[type="file"]').setInputFiles({
        name: 'conversations.json',
        mimeType: 'application/json',
        buffer: Buffer.from(EXPORT),
      });
      await dialog.getByRole('button', { name: en.agents.import.dialog.read }).click();

      const table = dialog.getByRole('table', { name: en.agents.import.preview.label });
      await expect(table).toBeVisible();
      await expect(table.getByRole('rowheader', { name: 'Packing list for Lisbon' })).toBeVisible();
      await expect(
        dialog.getByText(fill(en.agents.import.preview.found.other, { count: 2, source: 'ChatGPT' })),
      ).toBeVisible();
      await a11y.expectNoViolations();

      await dialog.getByRole('button', { name: fill(en.agents.import.dialog.importOther, { count: 2 }) }).click();
      await expect(dialog.getByText(fill(en.agents.import.result.imported.other, { count: 2 }))).toBeVisible();
      await a11y.expectNoViolations();

      if (!featureEnabled('chat')) return;
      await dialog.getByRole('link', { name: en.agents.import.result.openChat }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Packing list for Lisbon' })).toBeVisible();
    });
  }

  test('a file that is not an export says so at the field', async ({ page, scenario }) => {
    await scenario.goto(SAMPLE_PAGE);
    const settings = await openSettings(page);
    await settings.getByRole('button', { name: en.agents.import.open }).click();
    const dialog = page.getByRole('dialog', { name: en.agents.import.dialog.title });
    await dialog.locator('input[type="file"]').setInputFiles({
      name: 'notes.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"notes": []}'),
    });
    await dialog.getByRole('button', { name: en.agents.import.dialog.read }).click();
    await expect(dialog.getByText(en.agents.import.errors.unknownFormat).first()).toBeVisible();
  });
});
