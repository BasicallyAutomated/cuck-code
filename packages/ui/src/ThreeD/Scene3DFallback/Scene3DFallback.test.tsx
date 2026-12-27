import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { Scene3DFallback } from './Scene3DFallback.tsx';

afterEach(cleanup);

describe('Scene3DFallback', () => {
  it.each(['unavailable', 'lost', 'failed'] as const)('says why it cannot draw (%s)', (reason) => {
    render(<Scene3DFallback reason={reason} />);
    expect(screen.getByRole('status')).toHaveTextContent(t(`ui.threeD.fallback.${reason}.title`));
    expect(screen.getByText(t(`ui.threeD.fallback.${reason}.description`))).toBeInTheDocument();
  });

  it('offers Reload view for a lost or failed view, never for a device without WebGL', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<Scene3DFallback reason="lost" onRetry={onRetry} />);
    await userEvent.click(screen.getByRole('button', { name: t('ui.threeD.fallback.retry') }));
    expect(onRetry).toHaveBeenCalledOnce();
    rerender(<Scene3DFallback reason="unavailable" onRetry={onRetry} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
