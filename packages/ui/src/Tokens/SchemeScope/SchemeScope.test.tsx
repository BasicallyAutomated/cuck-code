import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { SchemeScope } from './SchemeScope.tsx';

afterEach(cleanup);

describe('SchemeScope', () => {
  it('is a named group stamped with its scheme', () => {
    render(
      <SchemeScope scheme="dark" label={t('gallery.brand.schemes.dark')}>
        {t('gallery.brandType.specimen')}
      </SchemeScope>,
    );
    const group = screen.getByRole('group', { name: t('gallery.brand.schemes.dark') });
    expect(group).toHaveAttribute('data-scheme', 'dark');
    expect(group).toHaveTextContent(t('gallery.brandType.specimen'));
  });

  it('is a plain block without a label', () => {
    render(<SchemeScope scheme="light">{t('gallery.brandType.specimen')}</SchemeScope>);
    expect(screen.queryByRole('group')).toBeNull();
  });
});
