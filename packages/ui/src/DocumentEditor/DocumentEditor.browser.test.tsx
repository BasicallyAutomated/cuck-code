/**
 * DocumentEditor in a real engine: formatting goes through the browser's editing commands, so Undo takes it back
 * like typing; Split view fills a bounded container with the source beside the preview.
 */
import 'virtual:brand-tokens.css';
import '../styles/index.css';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { userEvent } from 'vitest/browser';
import { t } from '../../../../src/copy/index.ts';
import type { DocumentEditorProps } from '../types.ts';
import { DocumentEditor } from './DocumentEditor.tsx';

afterEach(async () => {
  await cleanup();
});

const label = t('gallery.documentEditor.label');

function Host(props: Partial<DocumentEditorProps> & { readonly initial: string }) {
  const [value, setValue] = useState(props.initial);
  return (
    <div style={{ inlineSize: '900px', blockSize: '400px', display: 'flex', flexDirection: 'column' }}>
      <DocumentEditor label={label} value={value} onChange={setValue} {...props} />
    </div>
  );
}

const field = (): HTMLTextAreaElement => {
  const element = document.querySelector<HTMLTextAreaElement>('[data-ui="document-editor"] textarea');
  if (element === null) throw new Error('no source field');
  return element;
};

describe('DocumentEditor (browser)', () => {
  it('formats through the editing commands, so Undo takes the format back', async () => {
    await render(<Host initial="make this bold" />);
    field().focus();
    field().setSelectionRange(5, 9);
    await userEvent.keyboard('{Control>}b{/Control}');
    expect(field().value).toBe('make **this** bold');
    expect([field().selectionStart, field().selectionEnd]).toEqual([7, 11]);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(field().value).toBe('make this bold');
  });

  it('Split view: the source and the preview side by side, filling the container', async () => {
    const screen = await render(
      <Host initial="# Hi" defaultMode="split" renderPreview={(markdown) => <p data-testid="preview">{markdown}</p>} />,
    );
    await expect.element(screen.getByTestId('preview')).toHaveTextContent('# Hi');
    const source = field().getBoundingClientRect();
    const preview = screen.getByTestId('preview').element().getBoundingClientRect();
    expect(preview.left).toBeGreaterThan(source.right - 1);
    expect(source.height).toBeGreaterThan(200);
  });
});
