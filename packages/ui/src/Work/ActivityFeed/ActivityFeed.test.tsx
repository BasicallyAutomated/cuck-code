import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import { ActivityFeed } from './ActivityFeed.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;
const AT = '2026-09-30T14:20:00.000Z';

describe('ActivityFeed', () => {
  it('is a named list of entries with its footer', () => {
    render(
      <ActivityFeed
        label={c('Activity')}
        entries={[
          { id: 'a', actor: { label: c('Sam') }, summary: c('One'), at: AT },
          { id: 'b', actor: { label: c('Robin') }, summary: c('Two'), at: AT },
        ]}
        footer={<p>more</p>}
      />,
    );
    expect(within(screen.getByRole('list', { name: 'Activity' })).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('more')).toBeInTheDocument();
  });
});
