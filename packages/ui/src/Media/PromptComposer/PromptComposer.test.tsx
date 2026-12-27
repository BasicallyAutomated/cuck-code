import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { PromptComposer } from './PromptComposer.tsx';

afterEach(cleanup);

const LABEL = t('gallery.imageEditing.promptComposer.label');
const SUBMIT = t('gallery.imageEditing.promptComposer.submit');

function Controlled({ onSubmit }: { readonly onSubmit: () => void }) {
  const [value, setValue] = useState('');
  return <PromptComposer label={LABEL} value={value} onChange={setValue} submitLabel={SUBMIT} onSubmit={onSubmit} />;
}

describe('PromptComposer', () => {
  it('types a prompt and submits by the button or Mod+Enter', async () => {
    const onSubmit = vi.fn();
    render(<Controlled onSubmit={onSubmit} />);
    const field = screen.getByLabelText(LABEL);
    await userEvent.type(field, 'a harbour');
    expect(field).toHaveValue('a harbour');
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: SUBMIT }));
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it('shows its error at the field', () => {
    render(
      <PromptComposer
        label={LABEL}
        value=""
        onChange={vi.fn()}
        submitLabel={SUBMIT}
        onSubmit={vi.fn()}
        error={t('gallery.imageStudio.imageGenerationCard.error')}
      />,
    );
    expect(screen.getByLabelText(LABEL)).toHaveAttribute('aria-invalid', 'true');
  });
});
