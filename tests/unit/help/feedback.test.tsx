/**
 * Send feedback (capability `help.feedback`; screenshots switched off here: `help.feedbackScreenshot`): the form
 * validates, shows the diagnostics exactly as they are sent, and sends them only when included.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeedbackRequest } from '../../../src/api/contract/index.ts';
import { collectDiagnostics, diagnosticsPayload } from '../../../src/app/help/diagnostics.ts';
import { FeedbackDialog } from '../../../src/app/help/FeedbackDialog.tsx';
import { t } from '../../../src/copy/index.ts';
import { createFakeApi, createTestServices, TestProviders } from '../shell/harness.tsx';

vi.mock('../../../config/capabilities.ts', async (importOriginal) =>
  (await import('../../setup/capabilities.ts')).withSwitches(importOriginal, {
    help: { feedback: true, feedbackScreenshot: false },
  }),
);

afterEach(cleanup);

function renderDialog(preset = '') {
  const sendFeedback = vi.fn((_request: FeedbackRequest) =>
    Promise.resolve({ id: 'f1', receivedAt: '2026-10-17T10:00:00Z' }),
  );
  const onClose = vi.fn();
  const services = createTestServices({ api: createFakeApi({ sendFeedback }) });
  render(
    <TestProviders services={services}>
      <FeedbackDialog open preset={preset} onClose={onClose} />
    </TestProviders>,
  );
  return { sendFeedback, onClose, platform: services.platform };
}

describe('feedback', () => {
  it('sends the kind, the message and the diagnostics shown, then closes', async () => {
    const user = userEvent.setup();
    const { sendFeedback, onClose, platform } = renderDialog();
    const dialog = await screen.findByRole('dialog', { name: t('help.feedback.title') });
    expect(within(dialog).queryByText(t('help.feedback.screenshot.label'))).toBeNull();

    await user.click(within(dialog).getByRole('radio', { name: t('help.feedback.categories.bug.label') }));
    await user.type(within(dialog).getByRole('textbox', { name: t('ui.help.feedback.message') }), 'It froze.');
    await user.click(within(dialog).getByRole('switch', { name: t('ui.help.feedback.includeDiagnostics') }));
    await user.click(within(dialog).getByRole('button', { name: t('ui.help.diagnostics.show') }));
    const expected = collectDiagnostics({ platform, reporter: null });
    const payload = within(dialog).getByRole('region', { name: t('ui.help.diagnostics.payloadLabel') });
    expect(payload.textContent).toBe(diagnosticsPayload(expected));

    await user.click(within(dialog).getByRole('button', { name: t('ui.help.feedback.submit') }));
    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(sendFeedback).toHaveBeenCalledWith({
      category: 'bug',
      message: 'It froze.',
      attachmentIds: [],
      diagnostics: expected,
    });
  });

  it('sends no diagnostics unless included, and opens as Contact support for `other`', async () => {
    const user = userEvent.setup();
    const { sendFeedback } = renderDialog('other');
    const dialog = await screen.findByRole('dialog', { name: t('help.feedback.supportTitle') });
    expect(within(dialog).getByRole('radio', { name: t('help.feedback.categories.other.label') })).toBeChecked();
    await user.type(within(dialog).getByRole('textbox', { name: t('ui.help.feedback.message') }), 'Hello');
    await user.click(within(dialog).getByRole('button', { name: t('ui.help.feedback.submit') }));
    await vi.waitFor(() => {
      expect(sendFeedback).toHaveBeenCalledWith(expect.objectContaining({ category: 'other', diagnostics: null }));
    });
  });

  it('asks for a kind before sending', async () => {
    const user = userEvent.setup();
    const { sendFeedback } = renderDialog();
    const dialog = await screen.findByRole('dialog', { name: t('help.feedback.title') });
    await user.click(within(dialog).getByRole('button', { name: t('ui.help.feedback.submit') }));
    expect(await within(dialog).findByRole('heading', { name: t('ui.help.feedback.errorTitle') })).toBeInTheDocument();
    expect(sendFeedback).not.toHaveBeenCalled();
  });
});
