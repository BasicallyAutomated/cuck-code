import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { PermissionControl } from './PermissionControl.tsx';

afterEach(cleanup);

describe('PermissionControl', () => {
  it('offers Allow, Ask and Never in a named group and reports a pick', async () => {
    const change = vi.fn();
    render(<PermissionControl value="ask" onChange={change} label={t('gallery.agents.sample.permission')} />);
    expect(screen.getByRole('group', { name: t('gallery.agents.sample.permission') })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('ui.permission.ask') })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.setup().click(screen.getByRole('button', { name: t('ui.permission.deny') }));
    expect(change).toHaveBeenCalledWith('deny');
  });

  it('ignores a pick while disabled, and takes other words', async () => {
    const change = vi.fn();
    render(
      <PermissionControl
        value="allow"
        onChange={change}
        disabled
        label={t('gallery.agents.sample.permission')}
        labels={{ deny: t('gallery.agents.sample.remove') }}
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: t('gallery.agents.sample.remove') }));
    expect(change).not.toHaveBeenCalled();
  });
});
