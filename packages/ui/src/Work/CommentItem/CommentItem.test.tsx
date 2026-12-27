import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { CommentItem } from './CommentItem.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;
const AT = '2026-09-30T14:20:00.000Z';

describe('CommentItem', () => {
  it('is an article with author, time, badge and body', () => {
    render(
      <CommentItem
        authorName="Scribe"
        avatar={{ label: c('Scribe'), icon: 'agent' }}
        at={AT}
        badge={{ id: 'r', label: c('Result') }}
      >
        {c('Here is a first pass.')}
      </CommentItem>,
    );
    const article = screen.getByRole('article');
    expect(within(article).getByText('Scribe', { selector: 'span' })).toBeInTheDocument();
    expect(article.querySelector('time')).toHaveAttribute('dateTime', AT);
    expect(within(article).getByText('Result')).toBeInTheDocument();
    expect(within(article).getByText('Here is a first pass.')).toBeInTheDocument();
  });
});
