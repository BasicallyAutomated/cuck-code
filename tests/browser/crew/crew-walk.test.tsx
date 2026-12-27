/**
 * A2.7's walk (and A2.33's model line): six nested subagents run by the REAL runtime crew, drawn by the crew bar,
 * the crew panel and the transcript view, on a desktop and on a phone in portrait:
 *  - the bar counts them ("6 subagents · 5 working · 1 waiting on you · … · 6 of 6 allowed");
 *  - each card's "doing now" is written from its current tool call;
 *  - a subagent's question surfaces in the parent, labelled with who asked, and answering it lets it finish;
 *  - the tree indents each level under the one that started it;
 *  - opening one shows its transcript beside the parent's (desktop) or as a full sheet (phone), with the trail back;
 *  - on the phone the panel is a bottom sheet, one card per row, every control a touch target tall.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { defineTool, defineToolSet, type StandardSchemaV1 } from '../../../packages/agent-runtime/src/tools/types.ts';
import {
  callTool,
  fixture,
  say,
  type Behaviour,
} from '../../../packages/agent-runtime/src/subagents/fixture.test-support.ts';
import { CrewWalk, questionBox } from './harness.tsx';

afterEach(async () => {
  await cleanup();
});

/** A tool that runs until the walk releases it, so the crew holds still while it is looked at. */
function blockingTools() {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const input: StandardSchemaV1<Record<string, unknown>> = {
    '~standard': { version: 1, vendor: 'walk', validate: (value) => ({ value: value as Record<string, unknown> }) },
  };
  const set = defineToolSet('tests', () => [
    defineTool<StandardSchemaV1<Record<string, unknown>>, string>({
      name: 'run_tests',
      description: 'walk: blocks until released',
      input,
      inputJsonSchema: {},
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (value) => (typeof value['command'] === 'string' ? value['command'] : ''),
      execute: async () => {
        await gate;
        return { ok: true, value: 'passed' };
      },
    }),
  ]);
  return {
    set,
    release: () => {
      release();
    },
  };
}

/** Root → Survey (→ Map the server → Read the routes) and Parser (→ Tokens → Edit the parser, which asks). */
const TREE: Readonly<Record<string, { readonly child: string; readonly command: string } | undefined>> = {
  Survey: { child: 'Map the server', command: 'pnpm test server' },
  'Map the server': { child: 'Read the routes', command: 'vitest routes' },
  Parser: { child: 'Tokens', command: 'pnpm test parser' },
  Tokens: { child: 'Edit the parser', command: 'vitest tokens' },
};

const behaviour: Behaviour = (call, _request, session) => {
  const title = session.title;
  if (title === 'root') {
    if (call === 1)
      return callTool(
        'start_subagent',
        {
          role: 'explorer',
          title: 'Survey',
          task: 'survey',
          tier: { tier: 'standard', reason: 'contained change in 2 files' },
        },
        'r1',
      );
    if (call === 2) return callTool('start_subagent', { role: 'coder', title: 'Parser', task: 'parser' }, 'r2');
    return say('started');
  }
  if (title === 'Edit the parser')
    return call === 1 ? callTool('edit_for_test', { path: 'src/parse.ts' }) : say('edited');
  if (title === 'Read the routes') return call === 1 ? callTool('run_tests', { command: 'vitest a1a' }) : say('read');
  const node = TREE[title];
  if (node === undefined) return say('?');
  if (call === 1) {
    const ask = node.child === 'Edit the parser' ? { mode: 'ask' } : {};
    return callTool('start_subagent', { role: 'coder', title: node.child, task: node.child, ...ask }, `${title}-1`);
  }
  if (call === 2) return callTool('run_tests', { command: node.command }, `${title}-2`);
  return say(`${title} done`);
};

async function startWalk(phone: boolean) {
  const tools = blockingTools();
  const questions = questionBox();
  const f = await fixture({
    behaviour,
    limit: 6,
    delayMs: 1,
    toolSets: [tools.set],
    answer: (by, request) => questions.ask(by, request),
  });
  await f.runRoot('go');
  const screen = await render(<CrewWalk crew={f.crew} questions={questions} phone={phone} />);
  return { f, tools, screen };
}

const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-ui="subagent-card"]')];
const cardOf = (title: string): HTMLElement => {
  const card = cards().find((element) => element.textContent.includes(title));
  if (card === undefined) throw new Error(`no card for ${title}`);
  return card;
};

describe('the crew walk (A2.7, A2.33)', () => {
  it('desktop: counts, doing-now lines, a question in the parent, the tree, the split transcript', async () => {
    await page.viewport(1280, 900);
    const { tools } = await startWalk(false);
    const bar = (): string => document.querySelector('[data-ui="crew-bar"]')?.textContent ?? '';

    await expect.poll(() => cards().length, { timeout: 10_000 }).toBe(6);
    await expect.poll(bar, { timeout: 10_000 }).toContain('1 waiting on you');
    expect(bar()).toContain('6 subagents');
    expect(bar()).toContain('5 working');
    expect(bar()).toContain('6 of 6 allowed');

    // The tree: each level indented under the one that started it, in tree order.
    expect(cards().map((card) => card.dataset['depth'])).toEqual(['0', '1', '2', '0', '1', '2']);
    const left = (title: string): number => cardOf(title).getBoundingClientRect().left;
    expect(left('Map the server')).toBeGreaterThan(left('Survey'));
    expect(left('Read the routes')).toBeGreaterThan(left('Map the server'));

    // "Doing now" from the current tool call; the model and why it was picked (A2.33).
    expect(cardOf('Read the routes').textContent).toContain('Now: run_tests vitest a1a');
    expect(cardOf('Survey').textContent).toContain('Model: test-model, because contained change in 2 files');
    expect(cardOf('Parser').textContent).toContain('Model: test-model');

    // The question surfaces in the parent, labelled; answering lets that subagent finish.
    const parent = document.querySelector('[data-testid="parent"]');
    expect(parent?.textContent).toContain('Asked by Edit the parser');
    expect(parent?.textContent).toContain('src/parse.ts');
    await userEvent.click(page.getByRole('button', { name: 'Allow once' }));
    await expect.poll(() => cardOf('Edit the parser').dataset['status'], { timeout: 10_000 }).toBe('done');
    await expect.poll(bar).not.toContain('waiting on you');

    // Opening one: its transcript beside the parent's, with the trail back to the session.
    await userEvent.click(page.getByRole('button', { name: 'Open Read the routes' }));
    const trail = page.getByRole('navigation', { name: 'Where you are' });
    await expect.element(trail).toBeVisible();
    expect(trail.element().textContent).toMatch(/Session.*Survey.*Map the server.*Read the routes/s);
    const panes = [...document.querySelectorAll('[data-open] > div')];
    expect(panes).toHaveLength(2);
    expect(panes[1]?.getBoundingClientRect().left ?? 0).toBeGreaterThan(panes[0]?.getBoundingClientRect().right ?? 0);

    tools.release();
    await expect.poll(() => cards().every((card) => card.dataset['status'] === 'done'), { timeout: 10_000 }).toBe(true);
    expect(bar()).not.toContain('working');
  });

  it('phone: the bar under the header, the panel a bottom sheet, one card per row, touch-sized controls', async () => {
    await page.viewport(390, 844);
    const { tools } = await startWalk(true);
    await expect
      .poll(() => document.querySelector('[data-ui="crew-bar"]')?.textContent ?? '', { timeout: 10_000 })
      .toContain('6 subagents');
    expect(cards()).toHaveLength(0); // closed until tapped

    await userEvent.click(page.getByRole('button', { name: /6 subagents/ }));
    const sheet = page.getByRole('dialog', { name: 'Subagents' });
    await expect.element(sheet).toBeVisible();
    await expect.poll(() => cards().length).toBe(6);
    const sheetBox = sheet.element().getBoundingClientRect();
    for (const card of cards()) {
      const box = card.getBoundingClientRect();
      expect(box.width).toBeGreaterThan(sheetBox.width * 0.6); // one card per row
      for (const button of card.querySelectorAll('button')) {
        expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
      }
    }
    expect(cards().map((card) => card.dataset['depth'])).toEqual(['0', '1', '2', '0', '1', '2']);

    // Opening one from the sheet: a full sheet of its transcript.
    await userEvent.click(page.getByRole('button', { name: 'Open Tokens' }));
    await expect.element(page.getByRole('navigation', { name: 'Where you are' })).toBeVisible();
    expect(document.querySelector('[data-testid="transcript-body"]')).not.toBeNull();
    tools.release();
  });
});
