import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { CitationChip } from './CitationChip.tsx';

afterEach(cleanup);

const source = {
  id: 's1',
  title: 'Barn swallow',
  url: 'https://www.example.org/birds',
  snippet: 'They drink in flight.',
};

describe('CitationChip', () => {
  it('is a focusable external link named by its number and source', () => {
    render(<CitationChip index={2} source={source} />);
    const link = screen.getByRole('link', {
      name: new RegExp(t('ui.citation.label', { index: '2', title: 'Barn swallow' })),
    });
    expect(link).toHaveAttribute('href', 'https://www.example.org/birds');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAccessibleName(
      `${t('ui.citation.label', { index: '2', title: 'Barn swallow' })} ${t('ui.link.external')}`,
    );
    // The visible number is decorative (the name repeats it).
    expect(link).toHaveTextContent('2');
  });

  it('never turns a refused URL into a link', () => {
    render(<CitationChip index={1} source={{ ...source, url: 'javascript:alert(1)' }} />);
    expect(screen.queryByRole('link')).toBeNull();
  });
});
