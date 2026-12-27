import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { CallDock } from './CallDock.tsx';

afterEach(cleanup);

describe('CallDock', () => {
  it('is a named region with the controls and Expand', async () => {
    const onExpand = vi.fn();
    const leave = vi.fn();
    render(
      <CallDock
        label={t('gallery.calls.callDock.label')}
        title={t('gallery.calls.callTile.sam')}
        controls={[
          {
            id: 'leave',
            icon: 'callEnd',
            label: t('gallery.calls.callControls.leave'),
            tone: 'danger',
            onPress: leave,
          },
        ]}
        onExpand={onExpand}
      />,
    );
    expect(screen.getByRole('region', { name: t('gallery.calls.callDock.label') })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.call.expand') }));
    expect(onExpand).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: t('gallery.calls.callControls.leave') }));
    expect(leave).toHaveBeenCalledTimes(1);
  });
});
