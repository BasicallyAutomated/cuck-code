import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { LocalePicker } from './LocalePicker.tsx';

afterEach(cleanup);

describe('LocalePicker', () => {
  it('offers the languages by name and reports the choice', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <LocalePicker
        label={t('gallery.platform.localePicker.label')}
        description={t('gallery.platform.localePicker.description')}
        value="system"
        onChange={onChange}
        options={[
          { value: 'system', label: t('gallery.platform.localePicker.system') },
          { value: 'de', label: t('gallery.platform.localePicker.german') },
        ]}
      />,
    );
    const select = screen.getByRole('combobox', { name: t('gallery.platform.localePicker.label') });
    expect(select).toHaveAccessibleDescription(t('gallery.platform.localePicker.description'));
    await user.selectOptions(select, 'de');
    expect(onChange).toHaveBeenCalledWith('de');
  });
});
