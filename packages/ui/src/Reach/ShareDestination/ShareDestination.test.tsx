import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShareDestination } from './ShareDestination.tsx';

afterEach(cleanup);

describe('ShareDestination', () => {
  it('one button named by its title and described by what happens', async () => {
    const onSelect = vi.fn();
    render(
      <ShareDestination icon="upload" title={'Save to Files'} description={'Upload the files'} onSelect={onSelect} />,
    );
    const button = screen.getByRole('button', { name: 'Save to Files' });
    expect(button).toHaveAccessibleDescription('Upload the files');
    await userEvent.click(button);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('pending: busy, and not chosen twice', async () => {
    const onSelect = vi.fn();
    render(<ShareDestination icon="upload" title={'Save to Files'} onSelect={onSelect} pending />);
    const button = screen.getByRole('button', { name: 'Save to Files' });
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
