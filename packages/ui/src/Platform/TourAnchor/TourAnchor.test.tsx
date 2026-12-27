import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { Button } from '../../Button/Button.tsx';
import { findTourAnchor } from './anchor.ts';
import { TourAnchor } from './TourAnchor.tsx';

afterEach(cleanup);

describe('TourAnchor', () => {
  it('marks its first child as the anchor, and finds nothing for an unknown id', () => {
    render(
      <TourAnchor id="gallery.start">
        <Button>{t('gallery.platform.tour.start')}</Button>
      </TourAnchor>,
    );
    expect(findTourAnchor('gallery.start')).toBe(
      screen.getByRole('button', { name: t('gallery.platform.tour.start') }),
    );
    expect(findTourAnchor('gallery.missing')).toBeNull();
  });
});
