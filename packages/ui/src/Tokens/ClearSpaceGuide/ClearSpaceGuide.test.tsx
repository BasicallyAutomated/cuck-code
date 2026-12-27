import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { ClearSpaceGuide } from './ClearSpaceGuide.tsx';

afterEach(cleanup);

describe('ClearSpaceGuide', () => {
  it('is one named figure; the mark inside is decorative', () => {
    const label = t('gallery.brandLogo.clearSpace', { size: 'lg' });
    render(<ClearSpaceGuide size="lg" label={label} />);
    const figure = screen.getByRole('img', { name: label });
    expect(figure.querySelectorAll('[role="img"], img[alt]:not([alt=""])')).toHaveLength(0);
  });
});
