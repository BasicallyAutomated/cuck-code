import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { Switch } from '../Switch/Switch.tsx';
import type { SheetProps } from '../types.ts';
import { Sheet } from './Sheet.tsx';

afterEach(cleanup);

const opener = t('gallery.sheet.openEnd');
const title = t('gallery.sheet.endTitle');
const field = t('gallery.sheet.unread');

function Harness({ edge, modal }: { readonly edge?: SheetProps['edge']; readonly modal?: boolean }) {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(false);
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        {opener}
      </Button>
      <Sheet
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={t('gallery.sheet.endDescription')}
        {...(edge === undefined ? {} : { edge })}
        {...(modal === undefined ? {} : { modal })}
      >
        <Switch label={field} checked={on} onChange={setOn} />
      </Sheet>
    </>
  );
}

describe('Sheet', () => {
  it('is a named modal dialog: focus moves in, Escape closes it and focus returns to the opener', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: opener }));
    const dialog = await screen.findByRole('dialog', { name: title });
    expect(dialog).toHaveAttribute('data-ui', 'sheet');
    expect(dialog).toHaveAccessibleDescription(t('gallery.sheet.endDescription'));
    await waitFor(() => {
      expect(screen.getByRole('switch', { name: field })).toHaveFocus();
    });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: opener })).toHaveFocus();
  });

  it('draws the end edge by default and the bottom edge on request (Dialog’s own surfaces)', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness />);
    await user.click(screen.getByRole('button', { name: opener }));
    const end = await screen.findByRole('dialog', { name: title });
    expect(end.className).toMatch(/end/);
    unmount();
    render(<Harness edge="bottom" />);
    await user.click(screen.getByRole('button', { name: opener }));
    const bottom = await screen.findByRole('dialog', { name: title });
    // The bottom edge is the surface Dialog's `sheet` presentation draws (the compact "More" list).
    expect(bottom.className).toMatch(/sheet/);
  });
});

describe('Sheet modal={false}', () => {
  it('keeps the page usable: no backdrop, an outside click does not close it, Escape does', async () => {
    const user = userEvent.setup();
    render(<Harness modal={false} />);
    await user.click(screen.getByRole('button', { name: opener }));
    const sheet = await screen.findByRole('dialog', { name: title });
    expect(sheet).not.toHaveAttribute('aria-modal', 'true');
    // The opener behind the sheet is still reachable and clicking it leaves the sheet open.
    await user.click(screen.getByRole('button', { name: opener }));
    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: title })).not.toBeInTheDocument();
    });
  });
});
