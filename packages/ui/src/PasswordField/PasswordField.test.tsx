import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { PasswordField } from './PasswordField.tsx';

afterEach(cleanup);

function Controlled() {
  const [value, setValue] = useState('');
  return (
    <PasswordField
      label={t('gallery.inputs.password.label')}
      autoComplete="new-password"
      value={value}
      onChange={setValue}
    />
  );
}

describe('PasswordField', () => {
  it('hides the text until the toggle is pressed, then shows it; the toggle keeps one name', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const input = screen.getByLabelText(t('gallery.inputs.password.label'));
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('autocomplete', 'new-password');
    await user.type(input, 'secret');
    const toggle = screen.getByRole('button', { name: t('ui.passwordField.show') });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(input).toHaveAttribute('type', 'text');
    expect(input).toHaveValue('secret');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await user.click(toggle);
    expect(input).toHaveAttribute('type', 'password');
  });
});
