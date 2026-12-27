import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { DiagnosticsPreview } from './DiagnosticsPreview.tsx';

afterEach(cleanup);

const PAYLOAD = JSON.stringify({ appVersion: '1.4.0', platform: 'web' }, null, 2);

describe('DiagnosticsPreview', () => {
  it('lists the facts and errors, and reveals the payload verbatim', async () => {
    render(
      <DiagnosticsPreview
        label={t('gallery.help.diagnosticsPreview.label')}
        fields={[
          { id: 'version', label: t('gallery.help.diagnosticsPreview.version'), value: '1.4.0' },
          { id: 'platform', label: t('gallery.help.diagnosticsPreview.platform'), value: 'web' },
        ]}
        errors={[{ id: 'e1', title: 'TypeError: x is undefined', at: '2026-10-17T10:00:00Z' }]}
        payload={PAYLOAD}
      />,
    );
    expect(screen.getByRole('region', { name: t('gallery.help.diagnosticsPreview.label') })).toBeInTheDocument();
    expect(screen.getByText('1.4.0')).toBeInTheDocument();
    expect(screen.getByText('TypeError: x is undefined')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('ui.help.diagnostics.show') }));
    expect(screen.getByRole('region', { name: t('ui.help.diagnostics.payloadLabel') })).toHaveTextContent(
      '"appVersion": "1.4.0"',
    );
  });

  it('says there are no recent errors', () => {
    render(
      <DiagnosticsPreview label={t('gallery.help.diagnosticsPreview.label')} fields={[]} errors={[]} payload="{}" />,
    );
    expect(screen.getByText(t('ui.help.diagnostics.noErrors'))).toBeInTheDocument();
  });
});
