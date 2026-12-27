import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { ConfirmHost } from './ConfirmHost.tsx';
import { requestConfirm, settleConfirm } from './store.ts';
import { useConfirm } from './useConfirm.ts';

afterEach(() => {
  settleConfirm(false);
  cleanup();
});

const title = t('gallery.confirmDialog.deleteTitle');
const confirmLabel = t('gallery.confirmDialog.deleteConfirm');
const cancel = t('ui.confirm.cancel');
const opener = t('gallery.confirmDialog.delete');

function Asker({ onAnswer }: { readonly onAnswer: (answer: boolean) => void }) {
  const confirm = useConfirm();
  return (
    <>
      <Button
        onClick={() => {
          void confirm({ title, confirmLabel, tone: 'danger' }).then(onAnswer);
        }}
      >
        {opener}
      </Button>
      <ConfirmHost />
    </>
  );
}

describe('ConfirmDialog', () => {
  it('is an alert dialog whose initial focus is the safe action; Escape cancels and focus returns', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<Asker onAnswer={onAnswer} />);
    await user.click(screen.getByRole('button', { name: opener }));
    const dialog = await screen.findByRole('alertdialog', { name: title });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: cancel })).toHaveFocus();
    });
    // Destructive: the confirm action is the danger button, and it comes after Cancel.
    const buttons = [...dialog.querySelectorAll('button')].map((button) => button.textContent);
    expect(buttons.indexOf(cancel)).toBeLessThan(buttons.indexOf(confirmLabel));
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledWith(false);
    });
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: opener })).toHaveFocus();
  });

  it('useConfirm resolves true on the confirming action', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<Asker onAnswer={onAnswer} />);
    await user.click(screen.getByRole('button', { name: opener }));
    await user.click(await screen.findByRole('button', { name: confirmLabel }));
    await waitFor(() => {
      expect(onAnswer).toHaveBeenCalledWith(true);
    });
  });

  it('a second question answers the first one false', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(<Asker onAnswer={onAnswer} />);
    await user.click(screen.getByRole('button', { name: opener }));
    await screen.findByRole('alertdialog', { name: title });
    await act(async () => {
      void requestConfirm({ title: t('gallery.confirmDialog.leaveTitle'), confirmLabel });
      await Promise.resolve();
    });
    expect(onAnswer).toHaveBeenCalledWith(false);
    expect(await screen.findByRole('alertdialog', { name: t('gallery.confirmDialog.leaveTitle') })).toBeInTheDocument();
  });

  it('keeps the dialog open while a promised action runs, then closes', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    function Harness() {
      const [open, setOpen] = useState(true);
      return (
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title={title}
          confirmLabel={confirmLabel}
          onConfirm={() =>
            new Promise<void>((resolve) => {
              finish = resolve;
            })
          }
        />
      );
    }
    render(<Harness />);
    await user.click(await screen.findByRole('button', { name: confirmLabel }));
    expect(screen.getByRole('alertdialog', { name: title })).toBeInTheDocument();
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
  });
});
