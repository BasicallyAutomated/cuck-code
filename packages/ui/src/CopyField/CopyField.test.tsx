import { cleanup, render, screen, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../src/copy/index.ts';
import userEvent from '@testing-library/user-event';
import type { UiHost } from '../types.ts';
import { UiHostContext } from '../UiProvider/host.ts';
import { CopyField } from './CopyField.tsx';

afterEach(cleanup);

/** Test data stands in for catalog text. */
const c = (text: string): CopyText => text as CopyText;

describe('CopyField', () => {
  it('copies the value through the host and says so', async () => {
    const copyText = vi.fn<UiHost['copyText']>(() => Promise.resolve(true));
    const host: UiHost = { openExternal: vi.fn(() => Promise.resolve(true)), copyText };
    render(
      <UiHostContext value={host}>
        <CopyField label={c('Link')} value="https://app.example/shared/x" />
      </UiHostContext>,
    );
    expect(screen.getByRole('textbox', { name: 'Link' })).toHaveValue('https://app.example/shared/x');
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: t('ui.copy.copy') }));
    });
    expect(copyText).toHaveBeenCalledWith('https://app.example/shared/x');
    expect(await screen.findByRole('button', { name: t('ui.copy.copied') })).toBeInTheDocument();
  });
});
