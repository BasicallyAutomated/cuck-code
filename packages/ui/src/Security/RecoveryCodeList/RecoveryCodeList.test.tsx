import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, type CopyText } from '../../../../../src/copy/index.ts';
import type { UiHost } from '../../types.ts';
import { UiHostContext } from '../../UiProvider/host.ts';
import { RecoveryCodeList } from './RecoveryCodeList.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;
const CODES = ['aaaaa-11111', 'bbbbb-22222'];

describe('RecoveryCodeList', () => {
  it('copies every code, one per line, and offers Download and New codes when given', async () => {
    const copyText = vi.fn<UiHost['copyText']>(() => Promise.resolve(true));
    const download = vi.fn();
    const regenerate = vi.fn();
    render(
      <UiHostContext value={{ openExternal: vi.fn(() => Promise.resolve(true)), copyText }}>
        <RecoveryCodeList label={c('Recovery codes')} codes={CODES} onDownload={download} onRegenerate={regenerate} />
      </UiHostContext>,
    );
    expect(screen.getByText(t('ui.recoveryCodes.description'))).toBeInTheDocument();
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: t('ui.recoveryCodes.copyAll') }));
    });
    expect(copyText).toHaveBeenCalledWith('aaaaa-11111\nbbbbb-22222');
    await userEvent.click(screen.getByRole('button', { name: t('ui.recoveryCodes.download') }));
    await userEvent.click(screen.getByRole('button', { name: t('ui.recoveryCodes.regenerate') }));
    expect(download).toHaveBeenCalledOnce();
    expect(regenerate).toHaveBeenCalledOnce();
  });

  it('offers only Copy all without the callbacks', () => {
    render(<RecoveryCodeList label={c('Recovery codes')} codes={CODES} />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
