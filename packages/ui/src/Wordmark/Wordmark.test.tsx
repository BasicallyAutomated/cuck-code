import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { installKitBrand, kitBrand, type KitWordmark } from '../adapters/brand.ts';
import { t } from '../adapters/strings.ts';
import { Wordmark } from './Wordmark.tsx';

const INSTALLED = kitBrand();

afterEach(() => {
  cleanup();
  installKitBrand(INSTALLED);
});

function withWordmark(wordmark: KitWordmark | undefined, logoUrl = INSTALLED.logoUrl): void {
  const { wordmark: _old, ...rest } = INSTALLED;
  installKitBrand({ ...rest, logoUrl, ...(wordmark === undefined ? {} : { wordmark }) });
}

// A made-up name (the brand audit keeps the real one in the brand file); 'BOX' has an O for the eye to take.
const ACME: KitWordmark = { lead: 'Acme', tail: 'BOX', eyeO: 'large' };
const eyeO = (container: HTMLElement) => container.querySelector('[data-part="eye-o"]');
const mark = (container: HTMLElement) => container.querySelector('img, [role="img"] [aria-hidden="true"]');

describe('Wordmark', () => {
  it('is named after the app and sets the two words, the second in the thread', () => {
    withWordmark(ACME, 'logo.svg');
    const { container } = render(<Wordmark />);
    const wordmark = screen.getByRole('img', { name: t('ui.brandMark.label') });
    expect(wordmark).toHaveAttribute('data-ui', 'wordmark');
    expect(container.textContent).toBe('AcmeBOX');
    expect(eyeO(container)).toBeNull();
  });

  it("on a large appearance the eye is the O of the second word, by default ('large')", () => {
    withWordmark(ACME, 'logo.svg');
    const { container } = render(<Wordmark size="lg" />);
    expect(eyeO(container)).not.toBeNull();
    expect(container.textContent).toBe('AcmeBX');
    // The eye once: no mark before the words as well.
    expect(container.querySelector('img')).toBeNull();
  });

  it("'always' puts the eye in the small lockup too; 'never' draws plain letters with the mark before them when large", () => {
    withWordmark({ ...ACME, eyeO: 'always' }, 'logo.svg');
    const always = render(<Wordmark />);
    expect(eyeO(always.container)).not.toBeNull();
    always.unmount();
    withWordmark({ ...ACME, eyeO: 'never' }, 'logo.svg');
    const never = render(<Wordmark size="lg" />);
    expect(eyeO(never.container)).toBeNull();
    expect(never.container.textContent).toBe('AcmeBOX');
    expect(never.container.querySelector('img')).not.toBeNull();
  });

  it('draws the mark before a small lockup on withMark, and nothing without a wordmark', () => {
    withWordmark(ACME, 'logo.svg');
    const lockup = render(<Wordmark withMark />);
    expect(mark(lockup.container)).not.toBeNull();
    lockup.unmount();
    withWordmark(undefined);
    const { container } = render(<Wordmark size="lg" />);
    expect(container.firstChild).toBeNull();
  });

  it('is hidden when decorative', () => {
    withWordmark(ACME, 'logo.svg');
    const { container } = render(<Wordmark size="lg" decorative />);
    expect(container.querySelector('[data-ui="wordmark"]')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('img')).toBeNull();
  });
});
