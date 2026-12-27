import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { TypingIndicator } from './TypingIndicator.tsx';

afterEach(cleanup);

const robin = t('gallery.chatKit.people.robin');
const sam = t('gallery.chatKit.people.sam');

describe('TypingIndicator', () => {
  it('names one person, counts several, and renders nothing for nobody', () => {
    const { container, rerender } = render(<TypingIndicator people={[robin]} />);
    expect(screen.getByText(t('ui.chat.typing.one', { name: robin }))).toBeInTheDocument();
    rerender(<TypingIndicator people={[robin, sam]} />);
    expect(screen.getByText(t('ui.chat.typing.other', { count: '2' }))).toBeInTheDocument();
    rerender(<TypingIndicator people={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('is not a live region, and its swell is decorative', () => {
    const { container } = render(<TypingIndicator people={[robin]} />);
    expect(container.querySelector('[aria-live], [role="status"]')).toBeNull();
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
