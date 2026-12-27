import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { IssueList } from './IssueList.tsx';

afterEach(cleanup);

describe('IssueList', () => {
  it('a titled callout with one line per issue; a line with onSelect is a button', async () => {
    const onSelect = vi.fn();
    render(
      <IssueList
        title={t('gallery.feedback.issueList.title')}
        issues={[
          { id: 'a', text: t('gallery.feedback.issueList.first'), onSelect },
          { id: 'b', text: t('gallery.feedback.issueList.second') },
        ]}
      />,
    );
    expect(screen.getByText(t('gallery.feedback.issueList.title'))).toBeVisible();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: t('gallery.feedback.issueList.first') }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: t('gallery.feedback.issueList.second') })).toBeNull();
  });

  it('renders nothing without issues', () => {
    const { container } = render(<IssueList title={t('gallery.feedback.issueList.title')} issues={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
