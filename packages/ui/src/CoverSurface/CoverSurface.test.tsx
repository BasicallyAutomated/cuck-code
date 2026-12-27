import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { Button } from '../Button/Button.tsx';
import { CoverSurface } from './CoverSurface.tsx';

afterEach(cleanup);

describe('CoverSurface', () => {
  it('is a dialog named by its title, with header actions, a footer and a Close that says what it does', async () => {
    const onOpenChange = vi.fn();
    render(
      <CoverSurface
        open
        onOpenChange={onOpenChange}
        title={t('gallery.voiceMode.coverSurface.title')}
        detail={t('gallery.voiceMode.coverSurface.detail')}
        headerActions={<span>{t('gallery.calls.callDock.hide')}</span>}
        footer={<span>{t('gallery.voiceMode.coverSurface.done')}</span>}
        closeLabel={t('ui.call.minimize')}
      >
        <p>{t('gallery.voiceMode.coverSurface.body')}</p>
      </CoverSurface>,
    );
    const dialog = screen.getByRole('dialog', { name: t('gallery.voiceMode.coverSurface.title') });
    expect(dialog).toHaveAttribute('data-tone', 'calm');
    expect(screen.getByText(t('gallery.voiceMode.coverSurface.detail'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.voiceMode.coverSurface.done'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.call.minimize') }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('renders nothing while closed', () => {
    const onOpenChange = vi.fn();
    render(
      <CoverSurface open={false} onOpenChange={onOpenChange} title={t('gallery.voiceMode.coverSurface.title')}>
        <p>{t('gallery.voiceMode.coverSurface.body')}</p>
      </CoverSurface>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the stage tone; Escape closes it and focus returns to the opener', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button
            onClick={() => {
              setOpen(true);
            }}
          >
            {t('gallery.voiceMode.coverSurface.openStage')}
          </Button>
          <CoverSurface
            open={open}
            onOpenChange={setOpen}
            title={t('gallery.voiceMode.coverSurface.title')}
            tone="stage"
          >
            <Button>{t('gallery.voiceMode.coverSurface.done')}</Button>
          </CoverSurface>
        </>
      );
    }
    render(<Harness />);
    const opener = screen.getByRole('button', { name: t('gallery.voiceMode.coverSurface.openStage') });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('data-tone', 'stage');
    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
    // Focus starts on Close, whose tooltip would take the first Escape; from the body's button it closes the surface.
    screen.getByRole('button', { name: t('gallery.voiceMode.coverSurface.done') }).focus();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(opener).toHaveFocus();
  });
});
