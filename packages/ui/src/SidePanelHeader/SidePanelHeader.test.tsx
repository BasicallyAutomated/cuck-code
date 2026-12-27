import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { SidePanelHeader } from './SidePanelHeader.tsx';

afterEach(cleanup);

describe('SidePanelHeader', () => {
  it('a heading that takes focus by ref, the actions, and Close', async () => {
    const onClose = vi.fn();
    const ref = createRef<HTMLHeadingElement>();
    render(<SidePanelHeader title="Habits" titleRef={ref} actions={<span>act</span>} onClose={onClose} />);
    const heading = screen.getByRole('heading', { level: 2, name: 'Habits' });
    expect(ref.current).toBe(heading);
    ref.current?.focus();
    expect(heading).toHaveFocus();
    expect(screen.getByText('act')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: t('ui.sidePanel.close') }));
    expect(onClose).toHaveBeenCalled();
  });

  it('no Close without onClose', () => {
    render(<SidePanelHeader title="Habits" />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
