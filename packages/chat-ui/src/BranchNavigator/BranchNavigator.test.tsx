import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { AnnouncerRegion } from '@cuckcode/ui/internal/Announcer/Announcer.tsx';
import { resetAnnouncerForTests } from '@cuckcode/ui/internal/Announcer/store.ts';
import { BranchNavigator } from './BranchNavigator.tsx';

beforeEach(resetAnnouncerForTests);
afterEach(cleanup);

function Harness({ start }: { readonly start: number }) {
  const [index, setIndex] = useState(start);
  return <BranchNavigator versions={{ ids: ['a', 'b', 'c'], index }} onChange={setIndex} />;
}

describe('BranchNavigator', () => {
  it('reads the position as words and shows "2 / 3"', () => {
    render(<Harness start={1} />);
    const group = screen.getByRole('group', { name: t('ui.branchNavigator.label') });
    expect(group).toHaveTextContent(t('ui.branchNavigator.counter', { index: '2', count: '3' }));
    expect(screen.getByText(t('ui.branchNavigator.position', { index: '2', count: '3' }))).toBeInTheDocument();
  });

  it('steps by keyboard, announces the new version, and keeps focus at the first one', async () => {
    const user = userEvent.setup();
    render(
      <>
        <AnnouncerRegion />
        <Harness start={1} />
      </>,
    );
    const group = screen.getByRole('group', { name: t('ui.branchNavigator.label') });
    const previous = screen.getByRole('button', { name: t('ui.branchNavigator.previous') });
    previous.focus();
    await user.keyboard('{Enter}');
    expect(group).toHaveTextContent(t('ui.branchNavigator.counter', { index: '1', count: '3' }));
    expect(screen.getByRole('status')).toHaveTextContent(t('ui.branchNavigator.position', { index: '1', count: '3' }));
    // At the first version the button is aria-disabled but still holds focus (never dropped to the body).
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    expect(previous).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(group).toHaveTextContent(t('ui.branchNavigator.counter', { index: '1', count: '3' }));
    await user.click(screen.getByRole('button', { name: t('ui.branchNavigator.next') }));
    await user.click(screen.getByRole('button', { name: t('ui.branchNavigator.next') }));
    expect(screen.getByRole('button', { name: t('ui.branchNavigator.next') })).toHaveAttribute('aria-disabled', 'true');
  });
});
