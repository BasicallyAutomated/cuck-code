import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../../src/copy/index.ts';
import { TypeSpecimen } from './TypeSpecimen.tsx';

afterEach(cleanup);

describe('TypeSpecimen', () => {
  it('renders its sample text as a paragraph', () => {
    render(
      <TypeSpecimen family="display" size="3xl" weight="medium">
        {t('gallery.brandType.specimen')}
      </TypeSpecimen>,
    );
    const text = screen.getByText(t('gallery.brandType.specimen')).closest('[data-ui="type-specimen"]');
    expect(text?.tagName).toBe('P');
  });
});
