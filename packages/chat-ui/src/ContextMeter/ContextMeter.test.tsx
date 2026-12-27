import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { formatCount, formatPercent } from '@cuckcode/ui/internal/Chat/format.ts';
import { ContextMeter } from './ContextMeter.tsx';

afterEach(cleanup);

describe('ContextMeter', () => {
  it('is a button named by the share that opens the details', async () => {
    render(<ContextMeter usedTokens={24_000} contextWindow={200_000} inputTokens={61_200} outputTokens={9_840} />);
    const percent = formatPercent(0.12);
    const button = screen.getByRole('button', { name: t('ui.chat.contextMeter.label', { percent }) });
    await userEvent.setup().click(button);
    expect(await screen.findByRole('dialog', { name: t('ui.chat.contextMeter.title') })).toBeInTheDocument();
    expect(
      screen.getByText(
        t('ui.chat.contextMeter.tokensValue', { used: formatCount(24_000), window: formatCount(200_000) }),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(formatCount(61_200))).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: t('ui.chat.contextMeter.ring', { percent }) })).toBeInTheDocument();
    expect(screen.queryByText(t('ui.chat.contextMeter.almostFull'))).toBeNull();
  });

  it('shows the cost and warns when the window is almost full', async () => {
    render(
      <ContextMeter usedTokens={194_000} contextWindow={200_000} cost={{ amountMicros: 2_031_000, currency: 'USD' }} />,
    );
    await userEvent.setup().click(screen.getByRole('button'));
    expect(await screen.findByText(t('ui.chat.contextMeter.full'))).toBeInTheDocument();
    expect(screen.getByText(t('ui.chat.contextMeter.cost'))).toBeInTheDocument();
    expect(screen.getByText(/2\.03/u)).toBeInTheDocument();
  });

  it('says "<1%" for a share that rounds to zero but is not empty', () => {
    render(<ContextMeter usedTokens={300} contextWindow={200_000} />);
    const percent = t('ui.chat.contextMeter.underOne', { percent: formatPercent(0.01) });
    expect(screen.getByRole('button', { name: t('ui.chat.contextMeter.label', { percent }) })).toBeInTheDocument();
  });
});
