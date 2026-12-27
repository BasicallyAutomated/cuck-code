import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { TextField } from '../TextField/TextField.tsx';
import { Dialog } from './Dialog.tsx';

afterEach(cleanup);

const title = t('gallery.overlays.dialogTitle');
const openLabel = t('gallery.overlays.dialogOpen');
const fieldLabel = t('gallery.overlays.dialogField');
const actionLabel = t('gallery.overlays.dialogConfirm');

function Harness() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        {openLabel}
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        footer={<Button variant="primary">{actionLabel}</Button>}
      >
        <TextField label={fieldLabel} value={value} onChange={setValue} />
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('moves focus to the first item, traps Tab, closes on Escape and returns focus to the opener', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: openLabel });
    await user.click(opener);

    const dialog = await screen.findByRole('dialog', { name: title });
    const field = screen.getByRole('textbox', { name: fieldLabel });
    await waitFor(() => {
      expect(field).toHaveFocus();
    });

    // Tab cycles inside: field → footer action → close → (focus guard redirects) back to the field.
    await user.tab();
    expect(screen.getByRole('button', { name: actionLabel })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: t('ui.dialog.close') })).toHaveFocus();
    await user.tab();
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(dialog).toContainElement(field);

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(opener).toHaveFocus();
  });

  it('closes from its close button', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: openLabel }));
    await screen.findByRole('dialog', { name: title });
    await user.click(screen.getByRole('button', { name: t('ui.dialog.close') }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: openLabel })).toHaveFocus();
  });
});
