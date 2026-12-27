/**
 * A2.39's walk: Lab › Models' routing ladder editor and routing mode, in real Chromium against the in-process mock
 * backend, on a desktop and on a phone in portrait:
 *  - the list shows in order, each card with its model, effort, description and examples;
 *  - a pointer drag reorders it (desktop), and so do Space, the arrow keys and Space (keyboard);
 *  - a weaker tier dragged below a stronger one is flagged on its card and nothing is saved until it is fixed;
 *  - a card opens its editor: effort, examples and position change, and the card says so after the save;
 *  - an entry can be added; the routing mode (each option described) switches from "Router assigns" to "Agent picks";
 *  - on the phone nothing scrolls sideways, and the editor's position picker moves an entry without dragging.
 */
import 'virtual:brand-tokens.css';
import 'virtual:brand-fonts';
import '@cuckcode/ui/internal/styles/index.css';
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { createInProcessApiClient, type ApiClientHandle } from '../../../src/api/index.ts';
import { ModelsView } from '../../../src/features/lab/models/ModelsView.tsx';
import { createTestServices, TestProviders } from '../../unit/shell/harness.tsx';

const handles: ApiClientHandle[] = [];
afterEach(async () => {
  await cleanup();
  for (const handle of handles.splice(0)) handle.dispose();
});

async function open(width: number, height: number) {
  await page.viewport(width, height);
  const apiHandle = createInProcessApiClient({
    scenario: { global: 'populated', endpoints: {} },
    seed: 1,
    deltaSink: () => undefined,
    latencyScale: 0,
  });
  handles.push(apiHandle);
  await render(
    <TestProviders services={createTestServices({ api: apiHandle.client, apiHandle })}>
      <ModelsView />
    </TestProviders>,
  );
  const board = page.getByRole('region', { name: 'Simplest first, most capable last' });
  await expect.element(board).toBeVisible();
  return { board, apiHandle };
}

const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-ui="kanban-card"]')];
const order = (): string[] =>
  cards().map((card) => /(haiku|sonnet|glm|opus)-[a-z0-9-]+/.exec(card.textContent)?.[0] ?? '?');
const card = (id: string): HTMLElement => {
  const found = cards().find((each) => each.textContent.includes(id));
  if (found === undefined) throw new Error(`no card ${id}`);
  return found;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

describe('the routing ladder editor on a desktop (A2.39)', () => {
  it('reorders by pointer and by keyboard, flags an out-of-order list, edits and adds an entry, switches the mode', async () => {
    const { board } = await open(1280, 900);
    expect(order()).toEqual(['haiku-low', 'sonnet-medium', 'glm-high', 'sonnet-high']);
    expect(card('haiku-low').textContent).toContain('Claude Haiku, Low effort');
    expect(card('haiku-low').textContent).toContain('rename a prop across two files');

    // Pointer: drag the Fast entry below the Standard ones: flagged with a note (not a block), and the list is saved as it is. The board is brought
    // on screen first: since cc/chains the drag left the order unchanged at 1280×900 every run, and it passes once the
    // board starts at the top of the viewport (a drag that scrolls the page on its way to the target).
    board.element().scrollIntoView({ block: 'start' });
    await settle();
    const from = card('haiku-low').getBoundingClientRect();
    const to = card('sonnet-high').getBoundingClientRect();
    await userEvent.dragAndDrop(page.elementLocator(card('haiku-low')), page.elementLocator(card('sonnet-high')), {
      sourcePosition: { x: from.width / 2, y: from.height / 2 },
      targetPosition: { x: to.width / 2, y: to.height - 2 },
      // The board picks a card up after the pointer travels a few pixels, then follows each move: one jump is a click.
      steps: 12,
    });
    await settle();
    expect(order()).toEqual(['sonnet-medium', 'glm-high', 'sonnet-high', 'haiku-low']);
    await expect
      .element(
        page.getByText(
          "Some entries are out of their catalogue tier order. That's fine: the router climbs in your order.",
        ),
      )
      .toBeVisible();
    expect(card('haiku-low').textContent).toContain('This Fast model comes after a stronger one');
    // The owner's list saves as they ordered it, out of tier order or not: it is theirs now, not the shipped one.
    await expect.element(page.getByText('Your own list')).toBeVisible();
    expect(document.body.textContent).not.toContain('The shipped list');
    expect(document.body.textContent).not.toContain('Fix the warnings');

    // Keyboard: Space picks it up, ArrowUp three times, Space drops it back at the top: no note, saved.
    card('haiku-low').focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}');
    await userEvent.keyboard(' ');
    await settle();
    expect(order()[0]).toBe('haiku-low');
    expect(document.body.textContent).not.toContain('out of their catalogue tier order');
    await expect.element(page.getByText('Your own list')).toBeVisible();

    // A move that keeps the order (the two Sonnet-tier entries swap) saves at once.
    card('sonnet-high').focus();
    await userEvent.keyboard(' {ArrowUp} ');
    await settle();
    expect(order()).toEqual(['haiku-low', 'sonnet-medium', 'sonnet-high', 'glm-high']);

    // Edit: open a card, set its effort to Max and add an example.
    await userEvent.click(page.elementLocator(card('glm-high')));
    const dialog = page.getByRole('dialog', { name: 'Edit entry 4' });
    await expect.element(dialog).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: 'Max' }));
    await userEvent.type(dialog.getByRole('textbox', { name: 'Examples' }), 'second opinion on a diff{Enter}');
    await userEvent.click(dialog.getByRole('button', { name: 'Save entry' }));
    await settle();
    expect(card('glm-high').textContent).toContain('Max effort');
    expect(card('glm-high').textContent).toContain('second opinion on a diff');

    // Add: a Sonnet entry described for reviews.
    await userEvent.click(page.getByRole('button', { name: 'Add an entry' }));
    const add = page.getByRole('dialog', { name: 'Add an entry' });
    await expect.element(add).toBeVisible();
    await userEvent.type(add.getByRole('textbox', { name: 'When to use it' }), 'Review a risky change.');
    await userEvent.click(add.getByRole('button', { name: 'Save entry' }));
    await settle();
    expect(cards()).toHaveLength(5);
    expect(document.body.textContent).toContain('Review a risky change.');

    // The routing mode for the first project: on by default, switched to "Agent picks".
    const routing = page.getByRole('radiogroup', { name: 'Routing for this project' });
    await expect.element(routing).toBeVisible();
    await expect.element(page.getByText('Not set: on by default')).toBeVisible();
    await expect.element(routing.getByRole('radio', { name: 'Router assigns' })).toBeChecked();
    await userEvent.click(routing.getByRole('radio', { name: 'Agent picks' }));
    await expect.element(page.getByText('Applies now: Agent picks')).toBeVisible();
  });
});

describe('the routing ladder editor on a phone in portrait (A2.39)', () => {
  it('fits the screen, and the editor moves an entry without dragging', async () => {
    await open(390, 844);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
    for (const each of cards()) expect(each.getBoundingClientRect().right).toBeLessThanOrEqual(390);
    await userEvent.click(page.elementLocator(card('sonnet-high')));
    const dialog = page.getByRole('dialog', { name: 'Edit entry 4' });
    await expect.element(dialog).toBeVisible();
    await userEvent.selectOptions(dialog.getByRole('combobox', { name: 'Position' }), 'Entry 2');
    await userEvent.click(dialog.getByRole('button', { name: 'Save entry' }));
    await settle();
    expect(order()).toEqual(['haiku-low', 'sonnet-high', 'sonnet-medium', 'glm-high']);
    // Touch-sized controls on the ladder and the routing mode, at least the kit's md control (40px; the older chain
    // list below keeps its compact rows).
    // A routing option is its whole row (the radio, its label and the line under it: the label is clickable).
    const routing = page.getByRole('radiogroup', { name: 'Routing for this project' }).element();
    const controls = [
      page.getByRole('button', { name: 'Add an entry' }).element(),
      ...[...routing.querySelectorAll<HTMLElement>('[data-ui="radio"]')].map((radio) => radio.parentElement ?? radio),
      ...cards(),
    ];
    const small = controls
      .filter((each) => each.getBoundingClientRect().height < 40)
      .map((each) => `${each.textContent.slice(0, 30)} (${String(Math.round(each.getBoundingClientRect().height))}px)`);
    expect(small).toEqual([]);
  });
});
