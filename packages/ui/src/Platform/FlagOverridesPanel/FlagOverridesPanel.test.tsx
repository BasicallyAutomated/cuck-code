import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { FlagState } from '../../types.ts';
import { FlagOverridesPanel } from './FlagOverridesPanel.tsx';

afterEach(cleanup);

const flag = (name: string, override: boolean | null): FlagState => ({
  name,
  description: name,
  defaultValue: false,
  remoteValue: null,
  override,
  value: override ?? false,
});

describe('FlagOverridesPanel', () => {
  it('lists every flag and resets the overrides (disabled while there are none)', async () => {
    const user = userEvent.setup();
    const onReset = vi.fn();
    const { rerender } = render(
      <FlagOverridesPanel
        label={t('gallery.platform.flags.label')}
        flags={[flag('a.one', null), flag('a.two', null)]}
        onOverride={vi.fn()}
        onReset={onReset}
      />,
    );
    const list = screen.getByRole('list', { name: t('gallery.platform.flags.label') });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('button', { name: t('ui.flagOverrides.reset') })).toBeDisabled();
    rerender(
      <FlagOverridesPanel
        label={t('gallery.platform.flags.label')}
        flags={[flag('a.one', true), flag('a.two', null)]}
        onOverride={vi.fn()}
        onReset={onReset}
      />,
    );
    await user.click(screen.getByRole('button', { name: t('ui.flagOverrides.reset') }));
    expect(onReset).toHaveBeenCalledOnce();
  });
});
