import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { IconButton } from '../IconButton/IconButton.tsx';
import { Text } from '../Text/Text.tsx';
import { Popover } from './Popover.tsx';

afterEach(cleanup);

const trigger = t('gallery.overlays.popoverTrigger');
const title = t('gallery.overlays.popoverTitle');
const body = t('gallery.overlays.popoverBody');

describe('Popover', () => {
  it('names its dialog by the title when there is one', async () => {
    const user = userEvent.setup();
    render(
      <Popover trigger={{ label: trigger }} title={title}>
        <Text>{body}</Text>
      </Popover>,
    );
    await user.click(screen.getByRole('button', { name: trigger }));
    expect(await screen.findByRole('dialog', { name: title })).toBeInTheDocument();
  });

  it('names an untitled popover by its trigger label (a dialog always has a name)', async () => {
    const user = userEvent.setup();
    render(
      <Popover trigger={{ icon: 'info', label: trigger }}>
        <Text>{body}</Text>
      </Popover>,
    );
    await user.click(screen.getByRole('button', { name: trigger }));
    const dialog = await screen.findByRole('dialog', { name: trigger });
    expect(dialog).toHaveAttribute('aria-label', trigger);
  });

  it('an icon trigger takes the IconButton look it is given (secondary floats over content), else stays ghost', () => {
    const { unmount } = render(<IconButton icon="info" label={body} variant="secondary" />);
    const secondary = screen.getByRole('button', { name: body }).className;
    unmount();
    render(<IconButton icon="info" label={body} />);
    const ghost = screen.getByRole('button', { name: body }).className;
    cleanup();
    expect(secondary).not.toBe(ghost);
    const { unmount: drop } = render(
      <Popover trigger={{ icon: 'info', label: trigger, variant: 'secondary' }}>
        <Text>{body}</Text>
      </Popover>,
    );
    expect(screen.getByRole('button', { name: trigger }).className).toBe(secondary);
    drop();
    render(
      <Popover trigger={{ icon: 'info', label: trigger }}>
        <Text>{body}</Text>
      </Popover>,
    );
    expect(screen.getByRole('button', { name: trigger }).className).toBe(ghost);
  });
});
