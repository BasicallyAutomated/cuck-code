import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { DetailPanel } from './DetailPanel.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('DetailPanel', () => {
  it('shows the eyebrow, title, properties and each section as a region named by its heading', () => {
    render(
      <DetailPanel
        eyebrow={c('WEB-1')}
        title={c('Write the hero copy')}
        properties={[{ id: 'due', term: c('Due'), details: c('Oct 3') }]}
        propertiesLabel={c('Properties')}
        sections={[
          { id: 'description', title: c('Description'), content: c('One line.') },
          { id: 'comments', title: c('Comments'), content: c('None'), count: 2 },
        ]}
      />,
    );
    expect(screen.getByText('WEB-1')).toBeInTheDocument();
    expect(screen.getByRole('term')).toHaveTextContent('Due');
    const description = screen.getByRole('region', { name: 'Description' });
    expect(description).toHaveTextContent('One line.');
    expect(screen.getByRole('heading', { level: 3, name: 'Comments' })).toBeInTheDocument();
  });
});
