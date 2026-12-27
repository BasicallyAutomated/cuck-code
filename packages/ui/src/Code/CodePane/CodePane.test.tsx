import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { Button } from '../../Button/Button.tsx';
import { CodePane } from './CodePane.tsx';

afterEach(cleanup);

const PATH = t('gallery.codingEditor.codePane.path');

describe('CodePane', () => {
  it('is a region named by its title, with its facts, its controls and its body', () => {
    render(
      <CodePane
        title={PATH}
        mono
        icon="fileCode"
        meta={[{ id: 'language', label: t('ui.code.editor.language.typescript') }]}
        actions={<Button size="sm">{t('ui.code.editor.retry')}</Button>}
      >
        <p>body</p>
      </CodePane>,
    );
    const region = screen.getByRole('region', { name: PATH });
    expect(region).toHaveTextContent(t('ui.code.editor.language.typescript'));
    expect(screen.getByRole('button', { name: t('ui.code.editor.retry') })).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });

  it('draws no icon, facts or controls it was not given', () => {
    const { container } = render(
      <CodePane title={PATH} height="auto">
        <p>body</p>
      </CodePane>,
    );
    expect(container.querySelector('svg')).toBeNull();
    expect(container.querySelector('[data-ui="meta-line"]')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
