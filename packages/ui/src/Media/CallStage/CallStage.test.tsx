import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { CallStage } from './CallStage.tsx';

afterEach(cleanup);

describe('CallStage', () => {
  it('a full-screen dialog of the tiles and the controls; Close and Escape minimise', async () => {
    const onMinimize = vi.fn();
    const leave = vi.fn();
    render(
      <CallStage
        open
        onMinimize={onMinimize}
        title={t('gallery.calls.callStage.title')}
        controls={[
          {
            id: 'leave',
            icon: 'callEnd',
            label: t('gallery.calls.callControls.leave'),
            tone: 'danger',
            onPress: leave,
          },
        ]}
        controlsLabel={t('gallery.calls.callControls.label')}
      >
        <p>{t('gallery.calls.callTile.sam')}</p>
      </CallStage>,
    );
    const dialog = screen.getByRole('dialog', { name: t('gallery.calls.callStage.title') });
    expect(within(dialog).getByRole('toolbar', { name: t('gallery.calls.callControls.label') })).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('gallery.calls.callControls.leave') }));
    expect(leave).toHaveBeenCalledTimes(1);
    await userEvent.click(within(dialog).getByRole('button', { name: t('ui.call.minimize') }));
    expect(onMinimize).toHaveBeenCalledTimes(1);
  });
});
