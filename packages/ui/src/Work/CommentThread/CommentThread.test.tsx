import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import { CommentThread } from './CommentThread.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;
const AT = '2026-09-30T14:20:00.000Z';

describe('CommentThread', () => {
  it('lists comments oldest first, then the composer', () => {
    render(
      <CommentThread
        label={c('Comments')}
        comments={[
          { id: 'a', authorName: 'Robin', avatar: { label: c('Robin') }, at: AT, body: c('First') },
          { id: 'b', authorName: 'Sam', avatar: { label: c('Sam') }, at: AT, body: c('Second') },
        ]}
        composer={<p>composer</p>}
      />,
    );
    const items = within(screen.getByRole('list', { name: 'Comments' })).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('First'),
      expect.stringContaining('Second'),
    ]);
    expect(screen.getByText('composer')).toBeInTheDocument();
  });

  it('says when there are none', () => {
    render(<CommentThread label={c('Comments')} comments={[]} />);
    expect(screen.getByText(t('ui.work.comments.empty'))).toBeInTheDocument();
  });
});
