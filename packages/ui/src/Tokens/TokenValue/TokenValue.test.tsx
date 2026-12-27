import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { TokenValue } from './TokenValue.tsx';

afterEach(cleanup);

describe('TokenValue', () => {
  it('shows the value with its caption and a copy button named by it', () => {
    render(<TokenValue label={t('gallery.brand.schemes.light')} value="1.25rem" />);
    expect(screen.getByText('1.25rem')).toBeInTheDocument();
    expect(screen.getByText(t('gallery.brand.schemes.light'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('ui.tokenValue.copy', { value: '1.25rem' }) })).toBeInTheDocument();
  });

  it('can leave the copy button out', () => {
    render(<TokenValue value="1.25rem" copy={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
