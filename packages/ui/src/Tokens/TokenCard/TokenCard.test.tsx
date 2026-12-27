import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { TokenCard } from './TokenCard.tsx';

afterEach(cleanup);

describe('TokenCard', () => {
  it('names itself by its title and shows the token, value, note and extra content', () => {
    const title = t('gallery.brandShape.space', { step: '4' });
    render(
      <TokenCard title={title} token="--cc-space-4" value="1rem" note={t('gallery.brandType.specimen')}>
        {t('gallery.brand.schemes.light')}
      </TokenCard>,
    );
    const card = screen.getByText(title).closest('[data-ui="token-card"]');
    expect(card).toHaveAttribute('data-token', '--cc-space-4');
    expect(screen.getByText('--cc-space-4')).toBeInTheDocument();
    expect(screen.getByText('1rem')).toBeInTheDocument();
    expect(screen.getByText(t('gallery.brandType.specimen'))).toBeInTheDocument();
    expect(screen.getByText(t('gallery.brand.schemes.light'))).toBeInTheDocument();
  });
});
