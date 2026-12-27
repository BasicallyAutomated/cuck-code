import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { AccessibilityOption } from './AccessibilityOption.tsx';

afterEach(cleanup);

describe('AccessibilityOption', () => {
  it('renders an on/off option as a switch described by its line', async () => {
    const onChange = vi.fn();
    render(
      <AccessibilityOption
        icon="underline"
        label={t('gallery.personalize.accessibilityOption.switchLabel')}
        description={t('gallery.personalize.accessibilityOption.switchDescription')}
        control={{ kind: 'switch', checked: false, onChange }}
      />,
    );
    const toggle = screen.getByRole('switch', { name: t('gallery.personalize.accessibilityOption.switchLabel') });
    expect(toggle).toHaveAccessibleDescription(t('gallery.personalize.accessibilityOption.switchDescription'));
    await userEvent.click(toggle);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('renders a choice as labelled segments, with the status line', async () => {
    const onChange = vi.fn();
    render(
      <AccessibilityOption
        label={t('gallery.personalize.accessibilityOption.choiceLabel')}
        status={t('gallery.personalize.accessibilityOption.status')}
        control={{
          kind: 'choice',
          value: 'system',
          options: [
            { value: 'system', label: t('gallery.personalize.accessibilityOption.system') },
            { value: 'reduce', label: t('gallery.personalize.accessibilityOption.reduce') },
          ],
          onChange,
        }}
      />,
    );
    expect(screen.getByRole('group', { name: t('gallery.personalize.accessibilityOption.choiceLabel') })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent(t('gallery.personalize.accessibilityOption.status'));
    await userEvent.click(screen.getByRole('button', { name: t('gallery.personalize.accessibilityOption.reduce') }));
    expect(onChange).toHaveBeenCalledWith('reduce');
  });
});
