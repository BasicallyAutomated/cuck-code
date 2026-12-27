import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../src/copy/index.ts';
import { DescriptionList } from './DescriptionList.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('DescriptionList', () => {
  it('is a description list of term/details pairs, named by its label', () => {
    render(
      <DescriptionList
        layout="properties"
        label={c('Task properties')}
        items={[
          { id: 'status', term: c('Status'), details: c('In progress') },
          { id: 'due', term: c('Due'), details: c('Oct 3') },
        ]}
      />,
    );
    expect(screen.getByLabelText('Task properties').tagName).toBe('DL');
    const terms = screen.getAllByRole('term');
    expect(terms.map((term) => term.textContent)).toEqual(['Status', 'Due']);
    expect(screen.getAllByRole('definition')[0]).toHaveTextContent('In progress');
  });
});
