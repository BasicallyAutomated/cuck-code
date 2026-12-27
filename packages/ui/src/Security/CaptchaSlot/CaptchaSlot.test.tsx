import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CopyText } from '../../../../../src/copy/index.ts';
import type { CaptchaWidgetHost } from '../../types.ts';
import { CaptchaSlot } from './CaptchaSlot.tsx';

afterEach(cleanup);

const c = (text: string): CopyText => text as CopyText;

describe('CaptchaSlot', () => {
  it('lets the widget draw itself, describes the group, and removes the widget on unmount', () => {
    const removed = vi.fn();
    const widget: CaptchaWidgetHost = {
      mount: (element) => {
        element.append(Object.assign(document.createElement('span'), { textContent: 'Vendor widget' }));
        return removed;
      },
    };
    const { unmount } = render(
      <CaptchaSlot label={c('Human check')} widget={widget} description={c('Protected.')} error={c('Failed.')} />,
    );
    const group = screen.getByRole('group', { name: 'Human check' });
    expect(group).toHaveTextContent('Vendor widget');
    expect(group).toHaveAccessibleDescription('Protected. Failed.');
    unmount();
    expect(removed).toHaveBeenCalledOnce();
  });
});
