import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import type { FeedbackCategoryOption, FeedbackFormValue } from '../../types.ts';
import { FeedbackForm } from './FeedbackForm.tsx';

afterEach(cleanup);

type Kind = 'bug' | 'idea';
const CATEGORIES: readonly FeedbackCategoryOption<Kind>[] = [
  { value: 'bug', label: t('gallery.help.feedbackForm.bug') },
  { value: 'idea', label: t('gallery.help.feedbackForm.idea') },
];

function Harness({ onSubmit, withDiagnostics = true }: { onSubmit: () => void; withDiagnostics?: boolean }) {
  const [value, setValue] = useState<FeedbackFormValue<Kind>>({
    category: null,
    message: '',
    includeDiagnostics: false,
  });
  return (
    <FeedbackForm
      value={value}
      onChange={setValue}
      categories={CATEGORIES}
      onSubmit={onSubmit}
      {...(withDiagnostics ? { diagnostics: <p>{t('gallery.help.feedbackForm.diagnostics')}</p> } : {})}
    />
  );
}

describe('FeedbackForm', () => {
  it('asks for a kind and a message before it submits, then clears each error once fixed', async () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.help.feedback.submit') }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: t('ui.help.feedback.errorTitle') })).toBeInTheDocument();
    expect(screen.getAllByText(t('ui.help.feedback.categoryRequired')).length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('radio', { name: t('gallery.help.feedbackForm.idea') }));
    expect(screen.queryAllByText(t('ui.help.feedback.categoryRequired'))).toHaveLength(0);
    await userEvent.type(screen.getByRole('textbox', { name: t('ui.help.feedback.message') }), 'More themes, please.');
    await userEvent.click(screen.getByRole('button', { name: t('ui.help.feedback.submit') }));
    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it('shows the diagnostics preview only while Include diagnostics is on', async () => {
    render(<Harness onSubmit={vi.fn()} />);
    expect(screen.queryByText(t('gallery.help.feedbackForm.diagnostics'))).toBeNull();
    await userEvent.click(screen.getByRole('switch', { name: t('ui.help.feedback.includeDiagnostics') }));
    expect(screen.getByText(t('gallery.help.feedbackForm.diagnostics'))).toBeInTheDocument();
  });

  it('has no diagnostics switch without a preview', () => {
    render(<Harness onSubmit={vi.fn()} withDiagnostics={false} />);
    expect(screen.queryByRole('switch')).toBeNull();
  });
});
