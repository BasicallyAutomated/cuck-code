import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ImagePlaceholder } from './ImagePlaceholder.tsx';

afterEach(cleanup);

describe('ImagePlaceholder', () => {
  it('is decorative and takes the picture shape', () => {
    const { container } = render(<ImagePlaceholder aspect={2} />);
    const placeholder = container.querySelector<HTMLElement>('[data-ui="image-placeholder"]');
    expect(placeholder).toHaveAttribute('aria-hidden', 'true');
    expect(placeholder?.style.getPropertyValue('--_aspect')).toBe('2');
  });
});
