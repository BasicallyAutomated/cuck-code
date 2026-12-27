import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { RetentionPolicyRow } from './RetentionPolicyRow.tsx';

afterEach(cleanup);

const OPTIONS = [
  { value: 'forever', label: t('gallery.privacy.retentionPolicyRow.forever') },
  { value: '30', label: t('gallery.privacy.retentionPolicyRow.days30') },
];

describe('RetentionPolicyRow', () => {
  it('a choice: a select named by the data type', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <RetentionPolicyRow
        title={t('gallery.privacy.retentionPolicyRow.chat')}
        value="forever"
        options={OPTIONS}
        onChange={onChange}
      />,
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: t('gallery.privacy.retentionPolicyRow.chat') }),
      '30',
    );
    expect(onChange).toHaveBeenCalledWith('30');
  });

  it('set above the user: the value as text with who set it, no select', () => {
    render(
      <RetentionPolicyRow
        title={t('gallery.privacy.retentionPolicyRow.recordings')}
        value="30"
        options={OPTIONS}
        onChange={vi.fn()}
        lockedBy={t('gallery.privacy.retentionPolicyRow.setBy')}
      />,
    );
    expect(screen.queryByRole('combobox')).toBeNull();
    const group = screen.getByRole('group', { name: t('gallery.privacy.retentionPolicyRow.recordings') });
    expect(group).toHaveTextContent(t('gallery.privacy.retentionPolicyRow.days30'));
    expect(group).toHaveTextContent(t('gallery.privacy.retentionPolicyRow.setBy'));
  });
});
