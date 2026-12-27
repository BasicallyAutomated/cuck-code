/**
 * The chat power features on the main thread: a citation marker is a CitationChip for its source (plain "[n]"
 * without one), a mention of a participant is highlighted (plain text otherwise), math renders as MathML elements, and a Mermaid fence is a code block labelled as a diagram only
 * with the diagrams capability on (default off).
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CAPABILITIES } from '../../../config/capabilities.ts';
import {
  MarkdownBlocks,
  MarkdownCitationsContext,
  MarkdownMentionsContext,
  createInProcessMarkdownClient,
  type RenderedMessage,
} from '../../../src/app/markdown/index.ts';
import { UiProvider } from '@cuckcode/ui';
import { STRINGS } from './helpers.ts';

// Pins the switches these tests exercise, so they hold whatever config/capabilities.ts ships
// (`pnpm check:capabilities` runs them with each switch flipped).
vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { citations: true, math: true } }),
);

const client = createInProcessMarkdownClient({ strings: STRINGS, catalogHash: 'test' });

async function rendered(markdown: string, key: string): Promise<RenderedMessage> {
  await client.renderMessages([{ key, content: markdown, conversationId: 'c' }]);
  const message = client.store.get(key);
  if (!message) throw new Error('not rendered');
  return message;
}

const SOURCE = { id: 's1', title: 'Barn swallow migration', url: 'https://birds.example.org/migration' };

afterEach(() => {
  cleanup();
});

describe('citations', () => {
  it('draws "[1]" as the first source, and as text when there is no such source', async () => {
    const message = await rendered('They travel far [1] and fast [2].', 'cite');
    const view = render(
      <UiProvider>
        <MarkdownCitationsContext value={[SOURCE]}>
          <MarkdownBlocks message={message} />
        </MarkdownCitationsContext>
      </UiProvider>,
    );
    const link = view.getByRole('link', { name: /Barn swallow migration/ });
    expect(link.getAttribute('href')).toBe(SOURCE.url);
    expect(view.container.textContent).toContain('fast [2].');
  });

  it('without sources the text reads as written', async () => {
    const message = await rendered('Plain [1] text.', 'plain');
    const view = render(
      <UiProvider>
        <MarkdownBlocks message={message} />
      </UiProvider>,
    );
    expect(view.container.textContent).toBe('Plain [1] text.');
    expect(view.queryByRole('link')).toBeNull();
  });
});

describe('mentions', () => {
  it("highlights a participant's handle, and reads the name as written", async () => {
    const message = await rendered('@robin and @mateo, see @types/node', 'mention');
    const view = render(
      <UiProvider>
        <MarkdownMentionsContext value={new Set(['robin', 'sam'])}>
          <MarkdownBlocks message={message} />
        </MarkdownMentionsContext>
      </UiProvider>,
    );
    // The text is unchanged for everyone (no role, no label): the highlight is visual only.
    expect(view.container.textContent).toBe('@robin and @mateo, see @types/node');
    const highlighted = [...view.container.querySelectorAll('span')].filter((span) => span.className !== '');
    expect(highlighted.map((span) => span.textContent)).toEqual(['@robin']);
    expect(highlighted[0]?.getAttribute('role')).toBeNull();
  });

  it('highlights nothing without the participants', async () => {
    const message = await rendered('@robin here', 'mention-none');
    const view = render(
      <UiProvider>
        <MarkdownBlocks message={message} />
      </UiProvider>,
    );
    expect(view.container.textContent).toBe('@robin here');
    expect([...view.container.querySelectorAll('span')].filter((span) => span.className !== '')).toEqual([]);
  });
});

describe('math and diagrams', () => {
  it('renders MathML', async () => {
    const message = await rendered('Area $\\pi r^2$.\n\n$$\nx^2\n$$', 'math');
    const view = render(
      <UiProvider>
        <MarkdownBlocks message={message} />
      </UiProvider>,
    );
    const maths = view.container.querySelectorAll('math');
    expect(maths).toHaveLength(2);
    expect(maths[1]?.getAttribute('display')).toBe('block');
    expect(view.container.querySelector('[style]')).toBeNull();
  });

  it('labels a Mermaid fence only with the diagrams capability on', async () => {
    const message = await rendered('```mermaid\nflowchart LR\n  A --> B\n```', 'diagram');
    const view = render(
      <UiProvider>
        <MarkdownBlocks message={message} />
      </UiProvider>,
    );
    const label = CAPABILITIES.chat.diagrams ? 'Diagram' : 'mermaid';
    expect(view.container.textContent).toContain(label);
  });
});
