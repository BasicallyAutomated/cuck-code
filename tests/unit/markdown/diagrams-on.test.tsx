/**
 * `chat.diagrams` on (default off): a Mermaid fence is labelled "Diagram" and still shows its source (drawing it is
 * not built: docs/backlog.md › Diagrams); other fences keep their language. Off, a Mermaid fence is a plain code
 * block labelled `mermaid` (the default every other markdown test runs with).
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarkdownCode } from '../../../src/app/markdown/elements.tsx';
import { t } from '../../../src/copy/index.ts';
import { UiProvider } from '@cuckcode/ui';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, { chat: { diagrams: true } }),
);

afterEach(() => {
  cleanup();
});

const SOURCE = 'graph TD\n  A --> B';

describe('chat.diagrams on', () => {
  it('labels a Mermaid fence as a diagram, a code block of its source (not a drawing)', () => {
    const { container } = render(
      <UiProvider>
        <MarkdownCode language="mermaid" code={SOURCE} stateKey="code">
          <code>{SOURCE}</code>
        </MarkdownCode>
      </UiProvider>,
    );
    expect(screen.getByText(t('markdown.diagram'))).toBeVisible();
    expect(screen.queryByText('mermaid')).toBeNull();
    expect(container.querySelector('[data-ui="code-block"]')).toHaveTextContent('A --> B');
    expect(container.querySelector('svg[id^="mermaid"]')).toBeNull();
  });

  it('leaves other fences labelled with their language', () => {
    render(
      <UiProvider>
        <MarkdownCode language="ts" code="const a = 1;" stateKey="code" />
      </UiProvider>,
    );
    expect(screen.getByText('ts')).toBeVisible();
    expect(screen.queryByText(t('markdown.diagram'))).toBeNull();
  });
});
