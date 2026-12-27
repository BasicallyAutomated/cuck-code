import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { ActivityFeedItem } from './ActivityFeedItem.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;
const AT = '2026-09-30T14:20:00.000Z';

describe('ActivityFeedItem', () => {
  it('says who did what and when', () => {
    render(
      <ActivityFeedItem
        actor={{ label: c('Sam'), initials: 'S' }}
        summary={c('Sam moved WEB-1')}
        at={AT}
        icon="board"
      />,
    );
    expect(screen.getByText('Sam moved WEB-1')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Sam' })).toBeInTheDocument();
    expect(document.querySelector('time')).toHaveAttribute('dateTime', AT);
  });
});
