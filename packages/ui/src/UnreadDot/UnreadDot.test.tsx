import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../../../../src/copy/index.ts';
import { UnreadDot } from './UnreadDot.tsx';

afterEach(cleanup);

describe('UnreadDot', () => {
  it('says "New" to assistive technology by default, and what it is told to', () => {
    const { rerender } = render(<UnreadDot />);
    expect(screen.getByText(t('ui.unreadDot.label'))).toBeInTheDocument();
    rerender(<UnreadDot label={t('gallery.help.unreadDot.label')} />);
    expect(screen.getByText(t('gallery.help.unreadDot.label'))).toBeInTheDocument();
  });

  it('is silent with label null (the control it sits on says it)', () => {
    const { container } = render(<UnreadDot label={null} placement="corner" />);
    expect(container.textContent).toBe('');
    expect(container.querySelector('[data-ui="unread-dot"]')).not.toBeNull();
  });
});
